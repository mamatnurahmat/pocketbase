import { pb, apiUrl } from './pb';
import type { Iuran, Lampiran, StatusWarga, Tagihan, Warga } from './types';

/** Ambil daftar tagihan sesuai role (semua warga untuk mode pengurus). */
export async function listTagihan(
	wargaId: string,
	semuaWarga: boolean
): Promise<Tagihan[]> {
	const opts: Record<string, unknown> = {
		expand: 'iuran,warga,warga.user,lampiran'
	};
	if (!semuaWarga) opts.filter = `warga="${wargaId}"`;

	const records = await pb.collection('tagihan').getFullList<Tagihan>(opts);
	records.sort(
		(a, b) => new Date(b.created).getTime() - new Date(a.created).getTime()
	);
	return records;
}

export async function listIuranKodes(): Promise<string[]> {
	const items = await pb
		.collection('iuran')
		.getFullList<Iuran>({ sort: 'kode' });
	return items.map((i) => i.kode).filter(Boolean);
}

export async function listIuran(): Promise<Iuran[]> {
	return pb.collection('iuran').getFullList<Iuran>({ sort: '-kode' });
}

export async function listWargaAll(): Promise<Warga[]> {
	return pb
		.collection('warga')
		.getFullList<Warga>({ expand: 'user,status', sort: 'no_rumah' });
}

export async function listStatusAll(): Promise<StatusWarga[]> {
	return pb.collection('status').getFullList<StatusWarga>({ sort: 'nama' });
}

export async function getWargaByUser(userId: string): Promise<Warga> {
	return pb.collection('warga').getFirstListItem<Warga>(`user="${userId}"`);
}

// ── Generate & Custom Update Tagihan IPL (Pengurus) ──

export interface TagihanOverrideInput {
	warga_id: string;
	nominal?: number;
	jatuh_tempo?: string;
	skip?: boolean;
}

export interface TagihanGenerateRequest {
	iuran_id: string;
	mode: 'bulk' | 'selected';
	warga_ids?: string[];
	exclude_status_ids?: string[];
	nominal_dasar?: number;
	potongan_non_kebersihan?: number;
	jatuh_tempo?: string;
	update_existing_unpaid?: boolean;
	sync_master_iuran?: boolean;
	overrides?: TagihanOverrideInput[];
}

export interface TagihanPreviewItem {
	warga_id: string;
	no_rumah: string;
	nama_warga: string;
	status_id: string;
	status_warga: string;
	kebersihan: boolean;
	computed_nominal: number;
	final_nominal: number;
	jatuh_tempo: string;
	is_custom: boolean;
	existing_tagihan_id: string | null;
	existing_nominal: number | null;
	existing_status: string | null;
	action: 'create' | 'update' | 'skip';
	reason: string;
}

export interface TagihanPreviewResponse {
	iuran: { id: string; kode: string; nominal: number; jatuh_tempo: string };
	params: {
		mode: string;
		nominal_dasar: number;
		potongan_non_kebersihan: number;
		jatuh_tempo: string;
		update_existing_unpaid: boolean;
	};
	summary: {
		total_target: number;
		create: number;
		update: number;
		skip: number;
		total_nominal: number;
	};
	items: TagihanPreviewItem[];
}

export interface TagihanGenerateResponse {
	ok: boolean;
	iuran: { id: string; kode: string };
	summary: {
		created: number;
		updated: number;
		skipped: number;
		total_nominal: number;
	};
	results: Array<{
		warga_id: string;
		no_rumah: string;
		action: 'created' | 'updated' | 'skipped';
		tagihan_id: string | null;
		nominal: number | null;
		reason?: string;
	}>;
}

export interface TagihanCustomUpdateResponse {
	ok: boolean;
	updated_count: number;
	rejected_count: number;
	updated: Array<{
		tagihan_id: string;
		nominal: number;
		jatuh_tempo: string;
		status_pembayaran: string;
	}>;
	rejected: Array<{ tagihan_id: string; error: string }>;
}

async function pbJsonFetch<T>(
	path: string,
	method: 'POST' | 'PATCH',
	body: unknown
): Promise<T> {
	const url = pb.buildURL(path);
	const res = await fetch(url, {
		method,
		headers: {
			'Content-Type': 'application/json',
			Authorization: pb.authStore.token
		},
		body: JSON.stringify(body)
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		throw new Error(data?.error || data?.message || `HTTP ${res.status}`);
	}
	return data as T;
}

export function previewGenerateTagihan(
	payload: TagihanGenerateRequest
): Promise<TagihanPreviewResponse> {
	return pbJsonFetch<TagihanPreviewResponse>(
		'/api/p2s/tagihan/preview',
		'POST',
		payload
	);
}

export function executeGenerateTagihan(
	payload: TagihanGenerateRequest
): Promise<TagihanGenerateResponse> {
	return pbJsonFetch<TagihanGenerateResponse>(
		'/api/p2s/tagihan/generate',
		'POST',
		payload
	);
}

export function updateCustomTagihan(payload: {
	items: Array<{
		tagihan_id: string;
		nominal?: number;
		jatuh_tempo?: string;
		status_pembayaran?: string;
	}>;
	allow_paid_override?: boolean;
}): Promise<TagihanCustomUpdateResponse> {
	return pbJsonFetch<TagihanCustomUpdateResponse>(
		'/api/p2s/tagihan/custom',
		'PATCH',
		payload
	);
}

export function createIuran(payload: {
	kode: string;
	nominal: number;
	jatuh_tempo: string;
	keterangan?: string;
}): Promise<{ ok: boolean; iuran: Iuran }> {
	return pbJsonFetch<{ ok: boolean; iuran: Iuran }>(
		'/api/p2s/iuran/create',
		'POST',
		payload
	);
}

/** Panggil endpoint Flask untuk approve tagihan. */
export async function approveTagihan(id: string): Promise<{
	reference_no?: string;
	balance_before?: number;
	balance_after?: number;
}> {
	const res = await fetch(apiUrl('/v1/tagihan/approve'), {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: pb.authStore.token
		},
		body: JSON.stringify({ tagihan_id: id })
	});
	if (!res.ok) {
		let msg = `HTTP ${res.status}`;
		try {
			const err = await res.json();
			if (err?.message) msg = err.message;
		} catch {
			/* ignore parse error */
		}
		throw new Error(msg);
	}
	return res.json();
}

/** Upload lampiran bukti ke Flask (multipart). */
export async function uploadLampiran(
	tagihanId: string,
	file: File
): Promise<void> {
	const fd = new FormData();
	fd.append('tagihan_id', tagihanId);
	fd.append('file_bukti', file);

	const res = await fetch(apiUrl('/v1/tagihan/tambah-lampiran'), {
		method: 'POST',
		headers: { Authorization: pb.authStore.token },
		body: fd
	});
	if (!res.ok) {
		let msg = `HTTP ${res.status}`;
		try {
			const err = await res.json();
			if (err?.message) msg = err.message;
		} catch {
			/* ignore parse error */
		}
		throw new Error(msg);
	}
}

/** Normalisasi field lampiran (bisa single object atau array). */
export function asLampiranList(
	value: Lampiran | Lampiran[] | undefined
): Lampiran[] {
	if (!value) return [];
	return Array.isArray(value) ? value : [value];
}

export function isImageName(name: string | undefined): boolean {
	return !!name && /\.(jpg|jpeg|png|webp)$/i.test(name);
}

export function isPdfName(name: string | undefined): boolean {
	return !!name && /\.pdf$/i.test(name);
}

export function fileUrl(lmp: Lampiran): string {
	return `/api/files/${lmp.collectionId}/${lmp.id}/${lmp.file_bukti}`;
}
