#!/usr/bin/env node
/**
 * Import QRIS versi baru (mis. Rp 170.000 & Rp 135.000 dari folder Google Drive
 * yang diunduh ke lokal) dengan template poster HD + nominal otomatis, sambil
 * MEMPERTAHANKAN record & gambar versi lama (Rp 270.000) di PocketBase dalam
 * status `active = false` (tidak ditampilkan di app).
 *
 * Cara kerja:
 *   1. DRY-RUN (default — AMAN, tidak mengubah server):
 *      SOURCE_DIR=~/Downloads/QRIS-170000 \
 *      PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... \
 *      node scripts/import-qris-version.mjs
 *
 *   2. APPLY (nonaktifkan versi 270k -> buat record baru active=true):
 *      SOURCE_DIR=~/Downloads/QRIS-170000 \
 *      PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... \
 *      BACKUP_DIR=./qris-backups/new-170k-135k \
 *      [ONLY=C09] \
 *      [DEACTIVATE_OTHERS=1] \  # opsional: nonaktifkan juga 270k warga lain yg tdk ada di SOURCE_DIR
 *      APPLY=1 \
 *      node scripts/import-qris-version.mjs
 *
 *   3. ROLLBACK INSTAN (flip active balik ke versi 270k tanpa upload ulang):
 *      PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... \
 *      BACKUP_DIR=./qris-backups/new-170k-135k \
 *      ROLLBACK=1 \
 *      node scripts/import-qris-version.mjs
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
const SOURCE_DIR = (process.env.SOURCE_DIR || '').replace(/^~/, os.homedir());

const IS_DEV = process.env.DEV === '1' || process.env.DEV === 'true';
const APPLY = process.env.APPLY === '1' || process.env.APPLY === 'true';
const ROLLBACK = process.env.ROLLBACK === '1' || process.env.ROLLBACK === 'true';
const DEACTIVATE_OTHERS =
	process.env.DEACTIVATE_OTHERS === '1' || process.env.DEACTIVATE_OTHERS === 'true';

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
	process.env.BACKUP_DIR || path.resolve(process.cwd(), 'qris-backups', `v2-${stamp}`)
).replace(/^~/, os.homedir());
const OUT_DIR = (process.env.OUT_DIR || path.join(BACKUP_DIR, 'hd-generated')).replace(
	/^~/,
	os.homedir()
);

const QR_COLLECTION = IS_DEV ? 'dev_qr_codes' : 'qr_codes';
const WARGA_COLLECTION = 'warga';
const MAX_PB_FILE_BYTES = 1_048_576; // 1 MB

function log(...a) {
	console.log('[qris-v2]', ...a);
}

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
	if (!rawAmount) return { text: '', tag: '' };
	const num = Number(rawAmount);
	if (!Number.isFinite(num) || num <= 0) return { text: '', tag: '' };
	const isInt = Math.abs(num - Math.round(num)) < 1e-6;
	const formatted = isInt
		? Math.round(num).toLocaleString('id-ID')
		: num.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	const tag =
		num >= 1000 && num % 1000 === 0 ? `${Math.round(num / 1000)}k` : `${Math.round(num)}`;
	return { text: `Rp ${formatted}`, tag };
}

function parseQrisMetadata(payload, noRumah) {
	const root = parseTlv(payload);
	const t26 = root['26'] ? parseTlv(root['26']) : {};
	const t51 = root['51'] ? parseTlv(root['51']) : {};
	const t62 = root['62'] ? parseTlv(root['62']) : {};

	const merchant = (root['59'] || `${noRumah} SAWANGAN PRESTIGE 2`).trim();
	const nmid = (t51['02'] || '').trim();
	const terminal = (t62['07'] || 'A01').trim();
	const { text: amount, tag: amountTag } = formatRupiah((root['54'] || '').trim());
	const issuer = (t26['01'] || '').slice(0, 8) || '93600200';
	const cityRaw = (root['60'] || 'DEPOK').trim();
	const city = cityRaw.charAt(0).toUpperCase() + cityRaw.slice(1).toLowerCase();

	let version = '1.1.2026.10.20 (HD)';
	const m = (t62['05'] || '').match(/(\d{4})(\d{2})(\d{2})/);
	if (m) version = `1.1.${m[1]}.${m[2]}.${m[3]} (HD)`;

	const prettyMerchant = merchant
		.toLowerCase()
		.replace(/\b\w/g, (c) => c.toUpperCase())
		.replace(/^[a-z]\d+/i, (s) => s.toUpperCase());
	const footerLabel = `${prettyMerchant} — ${city}`;

	return { merchant, nmid, terminal, amount, amountTag, issuer, version, footerLabel };
}

function upscaleNearest(data, w, h, scale) {
	const w2 = w * scale;
	const h2 = h * scale;
	const out = new Uint8ClampedArray(w2 * h2 * 4);
	for (let y = 0; y < h2; y++) {
		const sy = Math.floor(y / scale);
		for (let x = 0; x < w2; x++) {
			const sx = Math.floor(x / scale);
			const si = (sy * w + sx) * 4;
			const di = (y * w2 + x) * 4;
			out[di] = data[si];
			out[di + 1] = data[si + 1];
			out[di + 2] = data[si + 2];
			out[di + 3] = data[si + 3];
		}
	}
	return { data: out, width: w2, height: h2 };
}

function binarize(data, thresh) {
	const out = new Uint8ClampedArray(data.length);
	for (let i = 0; i < data.length; i += 4) {
		const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
		const v = lum < thresh ? 0 : 255;
		out[i] = v;
		out[i + 1] = v;
		out[i + 2] = v;
		out[i + 3] = 255;
	}
	return out;
}

/** Decode QR tangguh: direct → upscale 3x → threshold sweep pada 4x upscale. */
function decodeQrBuffer(buf) {
	const png = PNG.sync.read(buf);
	const raw = new Uint8ClampedArray(png.data);

	const direct = jsQR(raw, png.width, png.height);
	if (direct?.data) return direct.data;

	const up3 = upscaleNearest(raw, png.width, png.height, 3);
	const r3 = jsQR(up3.data, up3.width, up3.height);
	if (r3?.data) return r3.data;

	const up4 = upscaleNearest(raw, png.width, png.height, 4);
	for (const th of [128, 150, 105, 175, 85]) {
		const bin = binarize(up4.data, th);
		const rb = jsQR(bin, up4.width, up4.height);
		if (rb?.data) return rb.data;
	}
	return null;
}

/** Pastikan file gambar sumber berupa PNG buffer (konversi JPG/WebP bila perlu). */
async function readAsPngBuffer(filePath, tmpDir) {
	const buf = await fs.readFile(filePath);
	if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
		return buf;
	}
	const converted = path.join(tmpDir, `${path.basename(filePath)}.png`);
	await execFileAsync('python3', [
		'-c',
		'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGBA").save(sys.argv[2], "PNG")',
		filePath,
		converted
	]);
	return fs.readFile(converted);
}

async function runRollback(pb) {
	const manifestPath = path.join(BACKUP_DIR, 'manifest.json');
	const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
	const items = ONLY_SET
		? manifest.items.filter((it) => ONLY_SET.has(it.no_rumah.toUpperCase()))
		: manifest.items;

	log(`ROLLBACK (flip active) dari ${manifestPath} → ${items.length} entri di ${QR_COLLECTION}`);
	const stats = { switchedBack: 0, skipped: 0, error: 0 };

	for (const it of items) {
		try {
			if (it.createdRecordId) {
				await pb.collection(QR_COLLECTION).update(it.createdRecordId, { active: false });
			}
			const prevId = it.deactivatedRecordIds?.[0];
			if (prevId) {
				await pb.collection(QR_COLLECTION).update(prevId, { active: true });
				process.stdout.write(`  ↺ ${it.no_rumah} — active dikembalikan ke record lama (${prevId})\n`);
				stats.switchedBack++;
			} else {
				stats.skipped++;
			}
		} catch (e) {
			stats.error++;
			console.warn(`  ! ${it.no_rumah} rollback gagal: ${e.message || e}`);
		}
	}
	log(`✓ Rollback selesai. ${JSON.stringify(stats)}`);
}

async function runImport(pb) {
	if (!SOURCE_DIR) {
		throw new Error('Env SOURCE_DIR wajib diisi (folder lokal hasil ekstrak Google Drive QRIS baru).');
	}

	const tmpDir = path.join(BACKUP_DIR, '.tmp-work');
	await fs.mkdir(OUT_DIR, { recursive: true });
	await fs.mkdir(tmpDir, { recursive: true });

	const allFiles = (await fs.readdir(SOURCE_DIR))
		.filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
		.sort();
	const files = ONLY_SET
		? allFiles.filter((f) =>
				ONLY_SET.has(f.replace(/\.(png|jpe?g|webp)$/i, '').trim().toUpperCase())
			)
		: allFiles;

	log(
		`Mode: ${APPLY ? 'APPLY (nonaktifkan lama + buat record baru active=true)' : 'DRY-RUN (generate + verifikasi, TANPA ubah server)'}`
	);
	log(`Sumber Drive lokal : ${SOURCE_DIR} (${allFiles.length} file, diproses: ${files.length})`);
	log(`Target koleksi     : ${QR_COLLECTION}`);
	log(`Output HD PNG      : ${OUT_DIR}`);

	const wargaList = await pb.collection(WARGA_COLLECTION).getFullList({ sort: 'no_rumah' });
	const wargaByRumah = new Map();
	for (const w of wargaList) {
		if (w.no_rumah) wargaByRumah.set(w.no_rumah.trim().toUpperCase(), w);
	}

	const existingQrs = await pb.collection(QR_COLLECTION).getFullList();
	const qrsByWarga = new Map();
	for (const q of existingQrs) {
		const arr = qrsByWarga.get(q.warga) || [];
		arr.push(q);
		qrsByWarga.set(q.warga, arr);
	}

	const manifest = {
		createdAt: new Date().toISOString(),
		pbUrl: PB_URL,
		collection: QR_COLLECTION,
		sourceDir: SOURCE_DIR,
		items: []
	};

	const processedWargaIds = new Set();
	const stats = {
		generated: 0,
		verified: 0,
		createdActive: 0,
		deactivatedOld: 0,
		wargaMissing: 0,
		failed: 0
	};

	for (const fname of files) {
		const noRumah = fname.replace(/\.(png|jpe?g|webp)$/i, '').trim().toUpperCase();
		const warga = wargaByRumah.get(noRumah);
		if (!warga) {
			console.warn(`  ! ${noRumah} — warga tidak ditemukan di PB`);
			stats.wargaMissing++;
			continue;
		}

		try {
			const srcBuf = await readAsPngBuffer(path.join(SOURCE_DIR, fname), tmpDir);
			const payload = decodeQrBuffer(srcBuf);
			if (!payload) throw new Error('gagal decode QR dari file sumber');
			if (!payload.startsWith('000201')) {
				throw new Error(`bukan payload EMVCo QRIS (${payload.slice(0, 16)}…)`);
			}

			const meta = parseQrisMetadata(payload, noRumah);
			const rawQrPath = path.join(tmpDir, `${noRumah}-raw.png`);
			await QRCode.toFile(rawQrPath, payload, {
				errorCorrectionLevel: 'H',
				margin: 0,
				width: 594,
				color: { dark: '#0B132B', light: '#FFFFFF' }
			});

			const suffix = meta.amountTag ? `-${meta.amountTag}` : '-new';
			const outFilename = `${noRumah}${suffix}.png`;
			const outPath = path.join(OUT_DIR, outFilename);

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

			const newBuf = await fs.readFile(outPath);
			if (newBuf.length > MAX_PB_FILE_BYTES) {
				throw new Error(`ukuran PNG HD > 1 MB (${newBuf.length} bytes)`);
			}
			const verifiedPayload = decodeQrBuffer(newBuf);
			if (verifiedPayload !== payload) {
				throw new Error('VERIFIKASI GAGAL: payload hasil render tidak cocok dengan sumber');
			}
			stats.verified++;

			const oldActive = (qrsByWarga.get(warga.id) || []).filter((r) => r.active === true);
			const deactivatedIds = [];
			let createdId = null;

			if (APPLY) {
				// Step A: nonaktifkan record lama (mis. 270k) TANPA menghapus/menimpa gambarnya
				for (const oldRec of oldActive) {
					await pb.collection(QR_COLLECTION).update(oldRec.id, { active: false });
					deactivatedIds.push(oldRec.id);
					stats.deactivatedOld++;
				}

				// Step B: buat record baru dengan active=true
				const fd = new FormData();
				fd.append('warga', warga.id);
				fd.append('code', crypto.randomUUID().replace(/-/g, ''));
				fd.append('active', 'true');
				fd.append('image', new Blob([newBuf], { type: 'image/png' }), outFilename);
				const created = await pb.collection(QR_COLLECTION).create(fd);
				createdId = created.id;
				stats.createdActive++;
			}

			processedWargaIds.add(warga.id);
			manifest.items.push({
				wargaId: warga.id,
				no_rumah: noRumah,
				nama: warga.nama || '',
				sourceFile: fname,
				outFile: outFilename,
				newBytes: newBuf.length,
				merchant: meta.merchant,
				nmid: meta.nmid,
				terminal: meta.terminal,
				amount: meta.amount,
				payload,
				deactivatedRecordIds: APPLY ? deactivatedIds : oldActive.map((r) => r.id),
				createdRecordId: createdId,
				status: APPLY ? 'activated-new' : 'verified-dry-run'
			});

			const tag = APPLY ? 'CREATED+ACTIVE' : 'VERIFIED';
			const amt = meta.amount || '(tanpa nominal)';
			process.stdout.write(
				`  ✓ ${noRumah} [${tag}] ${amt} | ${newBuf.length}B | arsip lama: ${oldActive.length} rec\n`
			);
		} catch (e) {
			stats.failed++;
			console.warn(`  ! ${noRumah}: ${e.message || e}`);
			manifest.items.push({
				wargaId: warga.id,
				no_rumah: noRumah,
				nama: warga.nama || '',
				sourceFile: fname,
				status: 'failed',
				error: e.message || String(e)
			});
		}
	}

	// Opsional: nonaktifkan juga record lama (270k) untuk rumah yang tidak ada di SOURCE_DIR
	if (APPLY && DEACTIVATE_OTHERS && !ONLY_SET) {
		for (const w of wargaList) {
			if (processedWargaIds.has(w.id)) continue;
			const oldActive = (qrsByWarga.get(w.id) || []).filter((r) => r.active === true);
			if (oldActive.length === 0) continue;
			const deactivatedIds = [];
			for (const oldRec of oldActive) {
				await pb.collection(QR_COLLECTION).update(oldRec.id, { active: false });
				deactivatedIds.push(oldRec.id);
				stats.deactivatedOld++;
			}
			manifest.items.push({
				wargaId: w.id,
				no_rumah: (w.no_rumah || w.id).trim().toUpperCase(),
				nama: w.nama || '',
				deactivatedRecordIds: deactivatedIds,
				createdRecordId: null,
				status: 'deactivated-only'
			});
			process.stdout.write(`  · ${w.no_rumah} [DEACTIVATED-ONLY] arsip lama dinonaktifkan\n`);
		}
	}

	await fs.rm(tmpDir, { recursive: true, force: true });
	await fs.writeFile(
		path.join(BACKUP_DIR, 'manifest.json'),
		JSON.stringify(manifest, null, 2)
	);

	log(`✓ Selesai. ${JSON.stringify(stats)}`);
	log(`  Manifest tersimpan di: ${path.join(BACKUP_DIR, 'manifest.json')}`);
	if (!APPLY) {
		log(`  (DRY-RUN: belum ada perubahan di server. Tambahkan APPLY=1 untuk eksekusi.)`);
	}
}

async function main() {
	if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
		console.error('❌ Env wajib: PB_ADMIN_EMAIL dan PB_ADMIN_PASSWORD (superuser).');
		process.exit(1);
	}
	const pb = new PocketBase(PB_URL);
	pb.autoCancellation(false);
	await pb.collection('_superusers').authWithPassword(ADMIN_EMAIL, ADMIN_PASSWORD);
	log(`Auth OK (_superusers: ${ADMIN_EMAIL})`);

	if (ROLLBACK) {
		await runRollback(pb);
	} else {
		await runImport(pb);
	}
}

main().catch((e) => {
	console.error('❌ Fatal:', e.message || e);
	process.exit(1);
});
