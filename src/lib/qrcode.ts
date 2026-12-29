import QRCode from 'qrcode';
import { pb } from './pb';
import type { QrCode } from './types';

const COLLECTION = 'qr_codes';
const QR_SIZE = 640;

function genToken(): string {
	if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
		return crypto.randomUUID().replace(/-/g, '');
	}
	return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

async function listByWarga(wargaId: string): Promise<QrCode[]> {
	try {
		return await pb
			.collection(COLLECTION)
			.getFullList<QrCode>({ filter: `warga="${wargaId}"` });
	} catch {
		return [];
	}
}

async function pngBlob(code: string): Promise<Blob> {
	const dataUrl = await QRCode.toDataURL(code, {
		errorCorrectionLevel: 'M',
		margin: 2,
		width: QR_SIZE,
		color: { dark: '#0F1A14', light: '#FFFFFF' }
	});
	const res = await fetch(dataUrl);
	return res.blob();
}

/**
 * Ambil QR aktif milik warga (hanya record dengan `active === true`).
 * - Ada record aktif → kembalikan record tsb (backfill PNG bila `image` kosong).
 * - Hanya ada record non-aktif (mis. versi lama Rp 270.000 yang diarsipkan) →
 *   kembalikan `null` agar TIDAK ditampilkan di app dan tidak auto-create dummy.
 * - Belum ada record sama sekali → buat baru + upload PNG.
 */
export async function getOrCreateQrForWarga(wargaId: string): Promise<QrCode | null> {
	const list = await listByWarga(wargaId);
	const active = list.find((r) => r.active === true) || null;
	if (active?.image) return active;

	if (active && !active.image) {
		try {
			const blob = await pngBlob(active.code);
			const fd = new FormData();
			fd.append('image', blob, `qr-${wargaId}.png`);
			return await pb.collection(COLLECTION).update<QrCode>(active.id, fd);
		} catch (e) {
			console.warn('qr image update failed:', e);
			return active;
		}
	}

	// Sudah ada record tapi semuanya non-aktif (arsip) → jangan tampilkan
	if (list.length > 0) return null;

	// Belum ada record sama sekali — buat baru
	const code = genToken();
	try {
		const blob = await pngBlob(code);
		const fd = new FormData();
		fd.append('warga', wargaId);
		fd.append('code', code);
		fd.append('active', 'true');
		fd.append('image', blob, `qr-${wargaId}.png`);
		return await pb.collection(COLLECTION).create<QrCode>(fd);
	} catch (e) {
		const again = await listByWarga(wargaId);
		return again.find((r) => r.active === true) || null;
	}
}

/** URL publik file image di PB (kosong string bila record belum punya image). */
export function getQrImageUrl(rec: QrCode | null | undefined): string {
	if (!rec || !rec.image) return '';
	return pb.files.getURL(rec, rec.image);
}

/**
 * Download PNG QR ke device.
 * Fetch file dari PB lalu trigger anchor download (agar filename bisa custom
 * & lintas-domain tetap jalan).
 */
export async function downloadQrImage(rec: QrCode, filename: string): Promise<void> {
	const url = getQrImageUrl(rec);
	if (!url) throw new Error('QR image belum tersedia');
	const res = await fetch(url);
	const blob = await res.blob();
	const objectUrl = URL.createObjectURL(blob);
	try {
		const a = document.createElement('a');
		a.href = objectUrl;
		a.download = filename;
		document.body.appendChild(a);
		a.click();
		document.body.removeChild(a);
	} finally {
		URL.revokeObjectURL(objectUrl);
	}
}
