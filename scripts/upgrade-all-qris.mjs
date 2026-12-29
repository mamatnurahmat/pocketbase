#!/usr/bin/env node
/**
 * Batch upgrade QRIS semua warga ke poster HD ber-watermark Prestige 2 Sawangan,
 * lengkap dengan backup lokal otomatis, verifikasi decode payload 100% identik,
 * dan fitur rollback instan.
 *
 * Alur kerja:
 *   1. DRY-RUN (default — AMAN, tidak mengubah server):
 *      - Download & backup semua gambar QRIS lama ke BACKUP_DIR/original/
 *      - Simpan BACKUP_DIR/manifest.json (peta record ID, nama file lama, payload asli)
 *      - Decode payload EMVCo asli dari setiap gambar lama
 *      - Generate QR Code ECC-H + render poster HD (1131x1600 px) ke OUT_DIR/
 *      - Verifikasi ketat: ukuran < 1 MB & decode ulang poster HD === payload asli
 *
 *   2. APPLY (upload ke PocketBase setelah puas dengan hasil di OUT_DIR):
 *      APPLY=1 ... node scripts/upgrade-all-qris.mjs
 *
 *   3. ROLLBACK (kembalikan gambar lama dari BACKUP_DIR/manifest.json ke PocketBase):
 *      ROLLBACK=1 BACKUP_DIR=./qris-backups/<timestamp> ... node scripts/upgrade-all-qris.mjs
 *
 * Env:
 *   PB_URL             default https://prestige2.sawangan.web.id
 *   PB_ADMIN_EMAIL     email superuser PocketBase (wajib untuk APPLY/ROLLBACK)
 *   PB_ADMIN_PASSWORD  password superuser PocketBase
 *   PB_USER_EMAIL      opsional (hanya untuk DRY-RUN read-only backup & generate)
 *   PB_USER_PASSWORD   opsional
 *   BACKUP_DIR         default ./qris-backups/<YYYYMMDD-HHMMSS>
 *   OUT_DIR            default <BACKUP_DIR>/hd-generated
 *   ONLY               opsional: batasi ke no_rumah tertentu (mis. ONLY=C09 atau ONLY=A01,A02)
 *   DEV=1              opsional: target koleksi dev_qr_codes
 *   APPLY=1            opsional: upload hasil terverifikasi ke PocketBase
 *   ROLLBACK=1         opsional: restore gambar asli dari BACKUP_DIR ke PocketBase
 */

import PocketBase from 'pocketbase';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RENDER_SCRIPT = path.join(__dirname, 'render-qris-poster.py');

const PB_URL = process.env.PB_URL || 'https://prestige2.sawangan.web.id';
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || process.env.PB_EMAIL;
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || process.env.PB_PASS;
const USER_EMAIL = process.env.PB_USER_EMAIL;
const USER_PASSWORD = process.env.PB_USER_PASSWORD;

const IS_DEV = process.env.DEV === '1' || process.env.DEV === 'true';
const APPLY = process.env.APPLY === '1' || process.env.APPLY === 'true';
const ROLLBACK = process.env.ROLLBACK === '1' || process.env.ROLLBACK === 'true';

const ONLY_SET = process.env.ONLY
	? new Set(
			process.env.ONLY.split(',')
				.map((s) => s.trim().toUpperCase())
				.filter(Boolean)
		)
	: null;

const stamp = new Date()
	.toISOString()
	.replace(/[-:]/g, '')
	.replace(/\..+/, '')
	.replace('T', '-');

const BACKUP_DIR = (
	process.env.BACKUP_DIR || path.resolve(process.cwd(), 'qris-backups', stamp)
).replace(/^~/, os.homedir());
const OUT_DIR = (process.env.OUT_DIR || path.join(BACKUP_DIR, 'hd-generated')).replace(
	/^~/,
	os.homedir()
);

const QR_COLLECTION = IS_DEV ? 'dev_qr_codes' : 'qr_codes';
const WARGA_COLLECTION = 'warga';
const MAX_PB_FILE_BYTES = 1_048_576; // 1 MB sesuai schema qr_codes.image

function log(...a) {
	console.log('[qris-upgrade]', ...a);
}

/** Parse EMVCo TLV string (2-digit tag + 2-digit length + value). */
function parseTlv(str) {
	const map = {};
	let i = 0;
	while (i + 4 <= str.length) {
		const tag = str.slice(i, i + 2);
		const len = Number(str.slice(i + 2, i + 4));
		if (Number.isNaN(len) || i + 4 + len > str.length) break;
		map[tag] = str.slice(i + 4, i + 4 + len);
		i += 4 + len;
	}
	return map;
}

function formatRupiah(rawAmount) {
	if (!rawAmount) return '';
	const num = Number(rawAmount);
	if (!Number.isFinite(num) || num <= 0) return '';
	const isInt = Math.abs(num - Math.round(num)) < 1e-6;
	const formatted = isInt
		? Math.round(num).toLocaleString('id-ID')
		: num.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	return `Rp ${formatted}`;
}

function parseQrisMetadata(payload, noRumah) {
	const root = parseTlv(payload);
	const t26 = root['26'] ? parseTlv(root['26']) : {};
	const t51 = root['51'] ? parseTlv(root['51']) : {};
	const t62 = root['62'] ? parseTlv(root['62']) : {};

	const merchant = (root['59'] || `${noRumah} SAWANGAN PRESTIGE 2`).trim();
	const nmid = (t51['02'] || '').trim();
	const terminal = (t62['07'] || 'A01').trim();
	const amount = formatRupiah((root['54'] || '').trim());
	const issuer = (t26['01'] || '').slice(0, 8) || '93600200';
	const cityRaw = (root['60'] || 'DEPOK').trim();
	const city = cityRaw.charAt(0).toUpperCase() + cityRaw.slice(1).toLowerCase();

	// Coba ambil tanggal dari tag 62.05 (format S20261020...)
	let version = '1.1.2026.10.20 (HD)';
	const m = (t62['05'] || '').match(/(\d{4})(\d{2})(\d{2})/);
	if (m) version = `1.1.${m[1]}.${m[2]}.${m[3]} (HD)`;

	// Format label footer: "C09 Sawangan Prestige 2 — Depok"
	const prettyMerchant = merchant
		.toLowerCase()
		.replace(/\b\w/g, (c) => c.toUpperCase())
		.replace(/^[a-z]\d+/i, (s) => s.toUpperCase());
	const footerLabel = `${prettyMerchant} — ${city}`;

	return { merchant, nmid, terminal, amount, issuer, version, footerLabel };
}

/** Decode QR dari PNG buffer (coba langsung, lalu fallback upscale 3x nearest). */
function decodeQrBuffer(buf) {
	const png = PNG.sync.read(buf);
	const direct = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
	if (direct?.data) return direct.data;

	// Upscale 3x nearest-neighbor untuk gambar kecil/buram
	const scale = 3;
	const w2 = png.width * scale;
	const h2 = png.height * scale;
	const out = new Uint8ClampedArray(w2 * h2 * 4);
	for (let y = 0; y < h2; y++) {
		const sy = Math.floor(y / scale);
		for (let x = 0; x < w2; x++) {
			const sx = Math.floor(x / scale);
			const si = (sy * png.width + sx) * 4;
			const di = (y * w2 + x) * 4;
			out[di] = png.data[si];
			out[di + 1] = png.data[si + 1];
			out[di + 2] = png.data[si + 2];
			out[di + 3] = png.data[si + 3];
		}
	}
	const up = jsQR(out, w2, h2);
	return up?.data || null;
}

async function authenticate(pb) {
	const useUserAuth = Boolean(USER_EMAIL && USER_PASSWORD && !ADMIN_EMAIL);
	if (ROLLBACK || APPLY) {
		if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
			throw new Error(
				'Mode APPLY / ROLLBACK wajib menggunakan PB_ADMIN_EMAIL dan PB_ADMIN_PASSWORD (superuser).'
			);
		}
	}
	if (useUserAuth) {
		await pb.collection('users').authWithPassword(USER_EMAIL, USER_PASSWORD);
		log(`Auth OK (users: ${USER_EMAIL}) — hanya untuk DRY-RUN backup & generate`);
	} else {
		if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
			throw new Error(
				'Set PB_ADMIN_EMAIL & PB_ADMIN_PASSWORD (atau PB_USER_EMAIL & PB_USER_PASSWORD untuk DRY-RUN).'
			);
		}
		await pb.collection('_superusers').authWithPassword(ADMIN_EMAIL, ADMIN_PASSWORD);
		log(`Auth OK (_superusers: ${ADMIN_EMAIL})`);
	}
}

async function runRollback(pb) {
	const manifestPath = path.join(BACKUP_DIR, 'manifest.json');
	const raw = await fs.readFile(manifestPath, 'utf8');
	const manifest = JSON.parse(raw);
	const items = ONLY_SET
		? manifest.items.filter((it) => ONLY_SET.has(it.no_rumah.toUpperCase()))
		: manifest.items;

	log(`ROLLBACK dari ${manifestPath} → ${items.length} warga ke koleksi ${QR_COLLECTION}`);
	const stats = { restored: 0, skipped: 0, error: 0 };

	for (const it of items) {
		if (!it.backupFile || !it.qrRecordId) {
			stats.skipped++;
			continue;
		}
		try {
			const origPath = path.join(BACKUP_DIR, it.backupFile);
			const buf = await fs.readFile(origPath);
			const fd = new FormData();
			fd.append(
				'image',
				new Blob([buf], { type: 'image/png' }),
				`${it.no_rumah}.png`
			);
			await pb.collection(QR_COLLECTION).update(it.qrRecordId, fd);
			process.stdout.write(`  ↺ ${it.no_rumah} — restored (${buf.length} bytes)\n`);
			stats.restored++;
		} catch (e) {
			stats.error++;
			console.warn(`  ! ${it.no_rumah} rollback gagal: ${e.message || e}`);
		}
	}
	log(`✓ Rollback selesai. ${JSON.stringify(stats)}`);
}

async function runUpgrade(pb) {
	const origDir = path.join(BACKUP_DIR, 'original');
	const tmpDir = path.join(BACKUP_DIR, '.tmp-raw-qr');
	await fs.mkdir(origDir, { recursive: true });
	await fs.mkdir(OUT_DIR, { recursive: true });
	await fs.mkdir(tmpDir, { recursive: true });

	log(`Mode: ${APPLY ? 'APPLY (backup + generate + verify + UPLOAD)' : 'DRY-RUN (backup + generate + verify, TANPA upload)'}`);
	log(`Target koleksi : ${QR_COLLECTION}`);
	log(`Backup lokal   : ${BACKUP_DIR}`);
	log(`Output HD PNG  : ${OUT_DIR}`);

	const wargaList = await pb.collection(WARGA_COLLECTION).getFullList({ sort: 'no_rumah' });
	const qrList = await pb.collection(QR_COLLECTION).getFullList();

	const qrByWarga = new Map();
	for (const q of qrList) {
		const prev = qrByWarga.get(q.warga);
		if (!prev || (!prev.active && q.active)) qrByWarga.set(q.warga, q);
	}

	const targets = ONLY_SET
		? wargaList.filter((w) => ONLY_SET.has((w.no_rumah || '').toUpperCase()))
		: wargaList;

	log(`Ditemukan ${wargaList.length} warga (diproses: ${targets.length})`);

	const manifest = {
		createdAt: new Date().toISOString(),
		pbUrl: PB_URL,
		collection: QR_COLLECTION,
		items: []
	};

	const stats = {
		backedUp: 0,
		generated: 0,
		verified: 0,
		uploaded: 0,
		skippedNoQr: 0,
		skippedNonQris: 0,
		failed: 0
	};

	for (const w of targets) {
		const noRumah = (w.no_rumah || w.id).trim();
		const rec = qrByWarga.get(w.id);

		if (!rec || !rec.image) {
			console.warn(`  · ${noRumah} — belum punya gambar QR di ${QR_COLLECTION}, dilewati`);
			stats.skippedNoQr++;
			continue;
		}

		try {
			// 1. Download & backup gambar lama
			const imgUrl = pb.files.getURL(rec, rec.image);
			const res = await fetch(imgUrl);
			if (!res.ok) throw new Error(`HTTP ${res.status} saat download gambar lama`);
			const oldBuf = Buffer.from(await res.arrayBuffer());

			const relBackup = path.join('original', `${noRumah}.png`);
			await fs.writeFile(path.join(BACKUP_DIR, relBackup), oldBuf);
			stats.backedUp++;

			// 2. Decode payload EMVCo asli
			const payload = decodeQrBuffer(oldBuf);
			if (!payload) {
				throw new Error('gagal decode QR dari gambar lama');
			}
			if (!payload.startsWith('000201')) {
				console.warn(`  · ${noRumah} — bukan payload EMVCo QRIS (${payload.slice(0, 16)}…), dilewati`);
				stats.skippedNonQris++;
				manifest.items.push({
					wargaId: w.id,
					no_rumah: noRumah,
					nama: w.nama || '',
					qrRecordId: rec.id,
					oldImage: rec.image,
					oldBytes: oldBuf.length,
					backupFile: relBackup,
					status: 'skipped-non-qris'
				});
				continue;
			}

			const meta = parseQrisMetadata(payload, noRumah);

			// 3. Generate raw QR ECC-H
			const rawQrPath = path.join(tmpDir, `${noRumah}-raw.png`);
			await QRCode.toFile(rawQrPath, payload, {
				errorCorrectionLevel: 'H',
				margin: 0,
				width: 594,
				color: { dark: '#0B132B', light: '#FFFFFF' }
			});

			// 4. Render poster HD
			const outPath = path.join(OUT_DIR, `${noRumah}.png`);
			await execFileAsync('python3', [
				RENDER_SCRIPT,
				'--qr-png',
				rawQrPath,
				'--out',
				outPath,
				'--merchant',
				meta.merchant,
				'--nmid',
				meta.nmid,
				'--terminal',
				meta.terminal,
				'--issuer',
				meta.issuer,
				'--version',
				meta.version,
				'--footer-label',
				meta.footerLabel,
				'--amount',
				meta.amount
			]);
			stats.generated++;

			// 5. Verifikasi ketat hasil render
			const newBuf = await fs.readFile(outPath);
			if (newBuf.length > MAX_PB_FILE_BYTES) {
				throw new Error(
					`ukuran PNG HD terlalu besar (${newBuf.length} bytes > batas 1 MB)`
				);
			}
			const verifiedPayload = decodeQrBuffer(newBuf);
			if (verifiedPayload !== payload) {
				throw new Error('VERIFIKASI GAGAL: payload hasil render tidak identik dengan payload asli!');
			}
			stats.verified++;

			// 6. Upload hanya jika APPLY=1
			let status = 'verified-dry-run';
			if (APPLY) {
				const fd = new FormData();
				fd.append('image', new Blob([newBuf], { type: 'image/png' }), `${noRumah}.png`);
				await pb.collection(QR_COLLECTION).update(rec.id, fd);
				stats.uploaded++;
				status = 'uploaded';
			}

			manifest.items.push({
				wargaId: w.id,
				no_rumah: noRumah,
				nama: w.nama || '',
				qrRecordId: rec.id,
				oldImage: rec.image,
				oldBytes: oldBuf.length,
				newBytes: newBuf.length,
				backupFile: relBackup,
				merchant: meta.merchant,
				nmid: meta.nmid,
				terminal: meta.terminal,
				amount: meta.amount,
				payload,
				status
			});

			const tag = APPLY ? 'UPLOADED' : 'VERIFIED';
			const amtSuffix = meta.amount ? ` | ${meta.amount}` : '';
			process.stdout.write(
				`  ✓ ${noRumah} [${tag}] ${oldBuf.length}B → ${newBuf.length}B | ${meta.merchant} (${meta.nmid})${amtSuffix}\n`
			);
		} catch (e) {
			stats.failed++;
			console.warn(`  ! ${noRumah}: ${e.message || e}`);
			manifest.items.push({
				wargaId: w.id,
				no_rumah: noRumah,
				nama: w.nama || '',
				qrRecordId: rec.id,
				oldImage: rec.image,
				status: 'failed',
				error: e.message || String(e)
			});
		}
	}

	await fs.rm(tmpDir, { recursive: true, force: true });
	await fs.writeFile(
		path.join(BACKUP_DIR, 'manifest.json'),
		JSON.stringify(manifest, null, 2)
	);

	log(`✓ Selesai. ${JSON.stringify(stats)}`);
	log(`  Manifest backup tersimpan di: ${path.join(BACKUP_DIR, 'manifest.json')}`);
	if (!APPLY) {
		log(`  (DRY-RUN: belum ada yang diubah di server. Tambahkan APPLY=1 untuk upload.)`);
	}
}

async function main() {
	const pb = new PocketBase(PB_URL);
	pb.autoCancellation(false);
	await authenticate(pb);

	if (ROLLBACK) {
		await runRollback(pb);
	} else {
		await runUpgrade(pb);
	}
}

main().catch((e) => {
	console.error('❌ Fatal:', e.message || e);
	process.exit(1);
});
