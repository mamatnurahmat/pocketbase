#!/usr/bin/env node
/**
 * Sinkronisasi koleksi `dev_*` di PocketBase agar schema & API rules sejajar
 * dengan koleksi produksi, serta seed data master `dev_status`.
 *
 * Usage:
 *   PB_ADMIN_EMAIL=... PB_ADMIN_PASSWORD=... node scripts/sync-dev-collections.mjs
 */

import PocketBase from 'pocketbase';

const PB_URL = process.env.PB_URL || 'https://prestige2.sawangan.web.id';
const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || process.env.PB_EMAIL;
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || process.env.PB_PASS;

if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
	console.error('❌ PB_ADMIN_EMAIL dan PB_ADMIN_PASSWORD wajib diisi.');
	process.exit(1);
}

const EXCLUDE_DEV = new Set(['users', 'warga', '_superusers']);

async function main() {
	const pb = new PocketBase(PB_URL);
	pb.autoCancellation(false);
	await pb.collection('_superusers').authWithPassword(ADMIN_EMAIL, ADMIN_PASSWORD);
	console.log(`[sync-dev] Auth OK (${ADMIN_EMAIL})`);

	const cols = await pb.collections.getFullList();
	const byName = new Map(cols.map((c) => [c.name, c]));
	const byId = new Map(cols.map((c) => [c.id, c]));

	const prodCols = cols
		.filter((c) => !c.system && !c.name.startsWith('dev_') && !EXCLUDE_DEV.has(c.name))
		.sort((a, b) => a.name.localeCompare(b.name));

	for (const prod of prodCols) {
		const devName = `dev_${prod.name}`;
		const dev = byName.get(devName);
		if (!dev) {
			console.warn(`  ! ${devName} tidak ada, dilewati`);
			continue;
		}

		const patch = {};
		let needsUpdate = false;

		// 1. Sync API rules
		for (const rk of ['listRule', 'viewRule', 'createRule', 'updateRule', 'deleteRule']) {
			if (dev[rk] !== prod[rk]) {
				patch[rk] = prod[rk];
				needsUpdate = true;
			}
		}

		// 2. Sync fields jika koleksi dev masih kosong custom fields-nya
		const prodCustom = (prod.fields || []).filter((f) => !f.system);
		const devCustom = (dev.fields || []).filter((f) => !f.system);
		if (devCustom.length === 0 && prodCustom.length > 0) {
			const sysFields = (dev.fields || []).filter((f) => f.system);
			const mapped = prodCustom.map((f) => {
				const copy = { ...f };
				delete copy.id; // biar PB generate field id baru
				if (copy.type === 'relation' && copy.collectionId) {
					const targetProd = byId.get(copy.collectionId);
					if (targetProd && !EXCLUDE_DEV.has(targetProd.name)) {
						const targetDev = byName.get(`dev_${targetProd.name}`);
						if (targetDev) copy.collectionId = targetDev.id;
					}
				}
				return copy;
			});
			patch.fields = [...sysFields, ...mapped];
			needsUpdate = true;
		}

		if (needsUpdate) {
			try {
				await pb.collections.update(dev.id, patch);
				const what = [
					patch.fields ? `fields(+${prodCustom.length})` : null,
					Object.keys(patch).some((k) => k.endsWith('Rule')) ? 'rules' : null
				]
					.filter(Boolean)
					.join(', ');
				console.log(`  ✓ ${devName} updated (${what})`);
			} catch (e) {
				console.warn(`  ! ${devName} gagal update: ${e.message || e}`, e.data || '');
			}
		} else {
			console.log(`  · ${devName} sudah sinkron`);
		}
	}

	// 3. Seed dev_status dari status (preserve id agar relasi warga.status cocok)
	const prodStatus = await pb.collection('status').getFullList();
	const devStatus = await pb.collection('dev_status').getFullList();
	const devStatusIds = new Set(devStatus.map((r) => r.id));
	let seededStatus = 0;
	for (const st of prodStatus) {
		if (devStatusIds.has(st.id)) continue;
		const payload = { id: st.id };
		for (const [k, v] of Object.entries(st)) {
			if (!['collectionId', 'collectionName', 'created', 'updated', 'expand'].includes(k)) {
				payload[k] = v;
			}
		}
		await pb.collection('dev_status').create(payload);
		seededStatus++;
	}
	console.log(`[sync-dev] dev_status: ${seededStatus} record baru disalin (total=${devStatus.length + seededStatus})`);
}

main().catch((e) => {
	console.error('❌ Fatal:', e.message || e);
	process.exit(1);
});
