<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import { fmtRupiah, toast } from '$lib/ui';
	import type { Iuran, StatusWarga, Warga } from '$lib/types';
	import {
		listIuran,
		listWargaAll,
		listStatusAll,
		createIuran,
		previewGenerateTagihan,
		executeGenerateTagihan,
		type TagihanPreviewItem,
		type TagihanPreviewResponse,
		type TagihanOverrideInput
	} from '$lib/tagihan';

	let {
		open = $bindable(false),
		onSuccess
	}: {
		open?: boolean;
		onSuccess?: () => void;
	} = $props();

	let step = $state<1 | 2>(1);
	let loadingMeta = $state(false);
	let loadingPreview = $state(false);
	let submitting = $state(false);

	let iuranList = $state<Iuran[]>([]);
	let wargaList = $state<Warga[]>([]);
	let statusList = $state<StatusWarga[]>([]);

	// Step 1 form
	let selectedIuranId = $state('');
	let mode = $state<'bulk' | 'selected'>('bulk');
	let selectedWargaIds = $state<string[]>([]);
	let searchWarga = $state('');
	let excludeStatusIds = $state<string[]>([]);
	let nominalDasar = $state(170000);
	let potonganNonKebersihan = $state(35000);
	let jatuhTempo = $state('');
	let updateExistingUnpaid = $state(false);
	let syncMasterIuran = $state(false);

	// Inline form: Buat Iuran Baru
	let showCreateIuran = $state(false);
	let creatingIuran = $state(false);
	let newIuranType = $state<'ipl' | 'custom'>('ipl');
	let newBulan = $state(String(new Date().getMonth() + 1).padStart(2, '0'));
	let newTahun = $state(String(new Date().getFullYear()));
	let newKode = $state('');
	let newNominal = $state(170000);
	let newJatuhTempo = $state('');
	let newKeterangan = $state('');

	function applyIplPreset() {
		const mm = String(newBulan).padStart(2, '0');
		const yyyy = String(newTahun).trim();
		const yy = yyyy.slice(-2);
		newKode = `IPL-${mm}-${yy}`;
		newJatuhTempo = `${yyyy}-${mm}-20`;
		newKeterangan = `Iuran Pengelolaan Lingkungan Bulan ${Number(mm)} ${yyyy}`;
	}

	function openCreateIuran() {
		showCreateIuran = !showCreateIuran;
		if (showCreateIuran) {
			newIuranType = 'ipl';
			newNominal = 170000;
			applyIplPreset();
		}
	}

	async function doCreateIuran() {
		const kode = newKode.trim().toUpperCase();
		if (!kode) {
			toast('Kode iuran wajib diisi.', 'err');
			return;
		}
		if (!newJatuhTempo) {
			toast('Jatuh tempo wajib diisi.', 'err');
			return;
		}
		creatingIuran = true;
		try {
			const res = await createIuran({
				kode,
				nominal: Number(newNominal) || 0,
				jatuh_tempo: newJatuhTempo,
				keterangan: newKeterangan.trim() || undefined
			});
			iuranList = [res.iuran, ...iuranList];
			pickIuran(res.iuran.id);
			showCreateIuran = false;
			toast(`Iuran ${res.iuran.kode} berhasil dibuat.`, 'ok');
		} catch (e) {
			toast(e instanceof Error ? e.message : 'Gagal membuat iuran baru.', 'err');
		} finally {
			creatingIuran = false;
		}
	}

	// Step 2 preview & per-row custom override
	let preview = $state<TagihanPreviewResponse | null>(null);
	let previewSearch = $state('');
	let rowNominal = $state<Record<string, number>>({});
	let rowJatuhTempo = $state<Record<string, string>>({});
	let rowSkip = $state<Record<string, boolean>>({});

	async function initMeta() {
		loadingMeta = true;
		try {
			const [iu, wg, st] = await Promise.all([
				listIuran(),
				listWargaAll(),
				listStatusAll()
			]);
			iuranList = iu;
			wargaList = wg;
			statusList = st;
			if (!selectedIuranId && iu.length > 0) {
				pickIuran(iu[0].id);
			}
		} catch (e) {
			toast(e instanceof Error ? e.message : 'Gagal memuat data referensi.', 'err');
		} finally {
			loadingMeta = false;
		}
	}

	$effect(() => {
		if (open) {
			step = 1;
			preview = null;
			void initMeta();
		}
	});

	function pickIuran(id: string) {
		selectedIuranId = id;
		const found = iuranList.find((i) => i.id === id);
		if (found) {
			nominalDasar = found.nominal || 170000;
			jatuhTempo = (found.jatuh_tempo || '').slice(0, 10);
			// Default potongan 35000 untuk IPL, 0 untuk non-IPL
			potonganNonKebersihan = /^IPL-/i.test(found.kode) ? 35000 : 0;
		}
	}

	const filteredWarga = $derived(
		wargaList.filter((w) => {
			if (!searchWarga.trim()) return true;
			const q = searchWarga.trim().toLowerCase();
			const nr = (w.no_rumah || '').toLowerCase();
			const nm = (w.expand?.user?.name || '').toLowerCase();
			return nr.includes(q) || nm.includes(q);
		})
	);

	function toggleWarga(id: string) {
		if (selectedWargaIds.includes(id)) {
			selectedWargaIds = selectedWargaIds.filter((x) => x !== id);
		} else {
			selectedWargaIds = [...selectedWargaIds, id];
		}
	}

	function toggleExcludeStatus(id: string) {
		if (excludeStatusIds.includes(id)) {
			excludeStatusIds = excludeStatusIds.filter((x) => x !== id);
		} else {
			excludeStatusIds = [...excludeStatusIds, id];
		}
	}

	async function goPreview() {
		if (!selectedIuranId) {
			toast('Pilih iuran terlebih dahulu.', 'err');
			return;
		}
		if (mode === 'selected' && selectedWargaIds.length === 0) {
			toast('Pilih minimal 1 warga.', 'err');
			return;
		}
		loadingPreview = true;
		try {
			const res = await previewGenerateTagihan({
				iuran_id: selectedIuranId,
				mode,
				warga_ids: mode === 'selected' ? selectedWargaIds : undefined,
				exclude_status_ids: excludeStatusIds,
				nominal_dasar: Number(nominalDasar),
				potongan_non_kebersihan: Number(potonganNonKebersihan),
				jatuh_tempo: jatuhTempo,
				update_existing_unpaid: updateExistingUnpaid
			});
			preview = res;
			const nomMap: Record<string, number> = {};
			const jtMap: Record<string, string> = {};
			const skipMap: Record<string, boolean> = {};
			for (const it of res.items) {
				nomMap[it.warga_id] = it.final_nominal;
				jtMap[it.warga_id] = (it.jatuh_tempo || '').slice(0, 10);
				skipMap[it.warga_id] = it.action === 'skip';
			}
			rowNominal = nomMap;
			rowJatuhTempo = jtMap;
			rowSkip = skipMap;
			previewSearch = '';
			step = 2;
		} catch (e) {
			toast(e instanceof Error ? e.message : 'Gagal memuat preview.', 'err');
		} finally {
			loadingPreview = false;
		}
	}

	const filteredPreview = $derived(
		(preview?.items || []).filter((it) => {
			if (!previewSearch.trim()) return true;
			const q = previewSearch.trim().toLowerCase();
			return (
				it.no_rumah.toLowerCase().includes(q) ||
				it.nama_warga.toLowerCase().includes(q)
			);
		})
	);

	function effectiveAction(it: TagihanPreviewItem): 'create' | 'update' | 'skip' {
		if (rowSkip[it.warga_id]) return 'skip';
		if (it.existing_tagihan_id) {
			if (updateExistingUnpaid && it.existing_status === 'Belum Dibayar') {
				return 'update';
			}
			return 'skip';
		}
		return 'create';
	}

	const liveSummary = $derived.by(() => {
		let create = 0;
		let update = 0;
		let skip = 0;
		let total = 0;
		for (const it of preview?.items || []) {
			const act = effectiveAction(it);
			if (act === 'create') {
				create++;
				total += Number(rowNominal[it.warga_id] ?? it.final_nominal) || 0;
			} else if (act === 'update') {
				update++;
				total += Number(rowNominal[it.warga_id] ?? it.final_nominal) || 0;
			} else {
				skip++;
			}
		}
		return { create, update, skip, total };
	});

	async function doGenerate() {
		if (!preview) return;
		if (liveSummary.create === 0 && liveSummary.update === 0) {
			toast('Tidak ada tagihan yang akan dibuat atau diupdate.', 'err');
			return;
		}
		submitting = true;
		try {
			const overrides: TagihanOverrideInput[] = [];
			for (const it of preview.items) {
				const nom = Number(rowNominal[it.warga_id] ?? it.final_nominal);
				const jt = rowJatuhTempo[it.warga_id] || it.jatuh_tempo.slice(0, 10);
				const skipped = !!rowSkip[it.warga_id];
				const changed =
					nom !== it.computed_nominal ||
					jt !== jatuhTempo ||
					(skipped && it.action !== 'skip');
				if (changed) {
					overrides.push({
						warga_id: it.warga_id,
						nominal: nom,
						jatuh_tempo: jt,
						skip: skipped
					});
				}
			}

			const res = await executeGenerateTagihan({
				iuran_id: selectedIuranId,
				mode,
				warga_ids: mode === 'selected' ? selectedWargaIds : undefined,
				exclude_status_ids: excludeStatusIds,
				nominal_dasar: Number(nominalDasar),
				potongan_non_kebersihan: Number(potonganNonKebersihan),
				jatuh_tempo: jatuhTempo,
				update_existing_unpaid: updateExistingUnpaid,
				sync_master_iuran: syncMasterIuran,
				overrides
			});

			toast(
				`Selesai: ${res.summary.created} dibuat, ${res.summary.updated} diupdate, ${res.summary.skipped} dilewati.`,
				'ok'
			);
			open = false;
			onSuccess?.();
		} catch (e) {
			toast(e instanceof Error ? e.message : 'Gagal generate tagihan.', 'err');
		} finally {
			submitting = false;
		}
	}
</script>

<Modal
	bind:open
	title={step === 1 ? 'Generate Tagihan IPL' : `Preview ${preview?.iuran.kode || ''}`}
	maxWidth={760}
>
	{#if loadingMeta}
		<p class="muted">Memuat data iuran &amp; warga…</p>
	{:else if step === 1}
		<div class="form">
			<div class="field">
				<div class="field-row">
					<label for="gen-iuran">Pilih Iuran</label>
					<button type="button" class="link-add" onclick={openCreateIuran}>
						{showCreateIuran ? '✕ Batal Tambah' : '+ Iuran Baru'}
					</button>
				</div>
				<select
					id="gen-iuran"
					value={selectedIuranId}
					onchange={(e) => pickIuran((e.currentTarget as HTMLSelectElement).value)}
				>
					{#each iuranList as iu (iu.id)}
						<option value={iu.id}>
							{iu.kode} — {fmtRupiah(iu.nominal || 0)}
						</option>
					{/each}
				</select>
			</div>

			{#if showCreateIuran}
				<div class="new-iuran-card">
					<div class="ni-head">
						<span>Buat Master Iuran Baru</span>
						<div class="ni-tabs">
							<button
								type="button"
								class:active={newIuranType === 'ipl'}
								onclick={() => {
									newIuranType = 'ipl';
									newNominal = 170000;
									applyIplPreset();
								}}
							>
								IPL Bulanan
							</button>
							<button
								type="button"
								class:active={newIuranType === 'custom'}
								onclick={() => {
									newIuranType = 'custom';
									newKode = '';
									newKeterangan = '';
								}}
							>
								Custom
							</button>
						</div>
					</div>

					{#if newIuranType === 'ipl'}
						<div class="grid-3">
							<div class="field">
								<label for="ni-bln">Bulan</label>
								<select
									id="ni-bln"
									bind:value={newBulan}
									onchange={applyIplPreset}
								>
									{#each ['01','02','03','04','05','06','07','08','09','10','11','12'] as m}
										<option value={m}>Bulan {Number(m)}</option>
									{/each}
								</select>
							</div>
							<div class="field">
								<label for="ni-thn">Tahun</label>
								<input
									id="ni-thn"
									type="number"
									min="2025"
									max="2035"
									bind:value={newTahun}
									oninput={applyIplPreset}
								/>
							</div>
							<div class="field">
								<label for="ni-kode">Kode</label>
								<input id="ni-kode" type="text" bind:value={newKode} />
							</div>
						</div>
					{:else}
						<div class="field">
							<label for="ni-kode-c">Kode Iuran (contoh: 17AN-08-27, THR-03-27)</label>
							<input
								id="ni-kode-c"
								type="text"
								placeholder="KODE-MM-YY"
								bind:value={newKode}
							/>
						</div>
					{/if}

					<div class="grid-3">
						<div class="field">
							<label for="ni-nom">Nominal (Rp)</label>
							<input id="ni-nom" type="number" min="0" step="1000" bind:value={newNominal} />
						</div>
						<div class="field">
							<label for="ni-jt">Jatuh Tempo</label>
							<input id="ni-jt" type="date" bind:value={newJatuhTempo} />
						</div>
						<div class="field">
							<label for="ni-ket">Keterangan</label>
							<input id="ni-ket" type="text" bind:value={newKeterangan} />
						</div>
					</div>

					<div class="ni-actions">
						<button
							type="button"
							class="btn-pri"
							onclick={doCreateIuran}
							disabled={creatingIuran}
						>
							{creatingIuran ? 'Menyimpan…' : 'Simpan & Pilih Iuran'}
						</button>
					</div>
				</div>
			{/if}

			<div class="grid-3">
				<div class="field">
					<label for="gen-nom">Nominal Normal (Rp)</label>
					<input id="gen-nom" type="number" min="0" step="1000" bind:value={nominalDasar} />
				</div>
				<div class="field">
					<label for="gen-pot">Potongan Non-Kebersihan (Rp)</label>
					<input id="gen-pot" type="number" min="0" step="1000" bind:value={potonganNonKebersihan} />
				</div>
				<div class="field">
					<label for="gen-jt">Jatuh Tempo</label>
					<input id="gen-jt" type="date" bind:value={jatuhTempo} />
				</div>
			</div>

			<div class="field">
				<span class="lbl">Target Warga</span>
				<div class="seg">
					<button
						type="button"
						class:active={mode === 'bulk'}
						onclick={() => (mode = 'bulk')}
					>
						Bulk Semua Warga ({wargaList.length})
					</button>
					<button
						type="button"
						class:active={mode === 'selected'}
						onclick={() => (mode = 'selected')}
					>
						Pilih Per-Warga ({selectedWargaIds.length})
					</button>
				</div>
			</div>

			{#if mode === 'selected'}
				<div class="picker">
					<div class="picker-bar">
						<input
							type="text"
							placeholder="Cari no. rumah atau nama…"
							bind:value={searchWarga}
						/>
						<button
							type="button"
							class="mini"
							onclick={() => (selectedWargaIds = filteredWarga.map((w) => w.id))}
						>
							Pilih Semua
						</button>
						<button
							type="button"
							class="mini"
							onclick={() => (selectedWargaIds = [])}
						>
							Kosongkan
						</button>
					</div>
					<div class="picker-list">
						{#each filteredWarga as w (w.id)}
							<label class="picker-item">
								<input
									type="checkbox"
									checked={selectedWargaIds.includes(w.id)}
									onchange={() => toggleWarga(w.id)}
								/>
								<span class="rm">{w.no_rumah}</span>
								<span class="nm">{w.expand?.user?.name || '-'}</span>
								{#if !w.kebersihan}
									<span class="tag-nokeb">Non-kebersihan</span>
								{/if}
							</label>
						{/each}
					</div>
				</div>
			{/if}

			{#if statusList.length > 0}
				<div class="field">
					<span class="lbl">Kecualikan Status Warga (opsional)</span>
					<div class="checks-inline">
						{#each statusList as st (st.id)}
							<label class="chk">
								<input
									type="checkbox"
									checked={excludeStatusIds.includes(st.id)}
									onchange={() => toggleExcludeStatus(st.id)}
								/>
								<span>{st.nama}</span>
							</label>
						{/each}
					</div>
				</div>
			{/if}

			<div class="opts">
				<label class="chk">
					<input type="checkbox" bind:checked={updateExistingUnpaid} />
					<span>Update tagihan <b>Belum Dibayar</b> yang sudah ada (tagihan Lunas/Menunggu tetap aman)</span>
				</label>
				<label class="chk">
					<input type="checkbox" bind:checked={syncMasterIuran} />
					<span>Ikut perbarui nominal master iuran ke {fmtRupiah(nominalDasar)}</span>
				</label>
			</div>

			<div class="actions">
				<button type="button" class="btn-sec" onclick={() => (open = false)}>
					Batal
				</button>
				<button
					type="button"
					class="btn-pri"
					onclick={goPreview}
					disabled={loadingPreview}
				>
					{loadingPreview ? 'Menghitung…' : 'Preview & Atur Custom →'}
				</button>
			</div>
		</div>
	{:else if preview}
		<div class="preview">
			<div class="sum-bar">
				<span class="badge b-new">Buat: {liveSummary.create}</span>
				<span class="badge b-upd">Update: {liveSummary.update}</span>
				<span class="badge b-skip">Lewati: {liveSummary.skip}</span>
				<span class="sum-total">Total: {fmtRupiah(liveSummary.total)}</span>
			</div>

			<input
				type="text"
				class="search-prev"
				placeholder="Filter rumah / nama untuk edit custom…"
				bind:value={previewSearch}
			/>

			<div class="tbl-wrap">
				<table>
					<thead>
						<tr>
							<th>Ikut</th>
							<th>Rumah</th>
							<th>Warga</th>
							<th>Aksi</th>
							<th>Nominal (Rp)</th>
							<th>Jatuh Tempo</th>
						</tr>
					</thead>
					<tbody>
						{#each filteredPreview as it (it.warga_id)}
							{@const act = effectiveAction(it)}
							{@const locked = !!it.existing_tagihan_id && (!updateExistingUnpaid || it.existing_status !== 'Belum Dibayar')}
							<tr class:is-skip={act === 'skip'}>
								<td>
									<input
										type="checkbox"
										checked={!rowSkip[it.warga_id] && !locked}
										disabled={locked}
										onchange={(e) => {
											rowSkip = {
												...rowSkip,
												[it.warga_id]: !(e.currentTarget as HTMLInputElement).checked
											};
										}}
									/>
								</td>
								<td class="rm">{it.no_rumah}</td>
								<td>
									<div class="w-name">{it.nama_warga || '-'}</div>
									<div class="w-meta">
										{it.kebersihan ? 'Kebersihan' : 'Non-kebersihan'}
										{#if it.status_warga}· {it.status_warga}{/if}
									</div>
								</td>
								<td>
									{#if act === 'create'}
										<span class="pill p-new">Baru</span>
									{:else if act === 'update'}
										<span class="pill p-upd">Update</span>
									{:else}
										<span class="pill p-skip">{it.existing_status || 'Skip'}</span>
									{/if}
								</td>
								<td>
									<input
										type="number"
										class="in-num"
										min="0"
										step="1000"
										disabled={act === 'skip'}
										value={rowNominal[it.warga_id] ?? it.final_nominal}
										oninput={(e) => {
											rowNominal = {
												...rowNominal,
												[it.warga_id]: Number((e.currentTarget as HTMLInputElement).value) || 0
											};
										}}
									/>
								</td>
								<td>
									<input
										type="date"
										class="in-date"
										disabled={act === 'skip'}
										value={rowJatuhTempo[it.warga_id] || it.jatuh_tempo.slice(0, 10)}
										onchange={(e) => {
											rowJatuhTempo = {
												...rowJatuhTempo,
												[it.warga_id]: (e.currentTarget as HTMLInputElement).value
											};
										}}
									/>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>

			<div class="actions">
				<button
					type="button"
					class="btn-sec"
					onclick={() => (step = 1)}
					disabled={submitting}
				>
					← Ubah Pengaturan
				</button>
				<button
					type="button"
					class="btn-pri"
					onclick={doGenerate}
					disabled={submitting || (liveSummary.create === 0 && liveSummary.update === 0)}
				>
					{submitting
						? 'Memproses…'
						: `Generate (${liveSummary.create + liveSummary.update} tagihan)`}
				</button>
			</div>
		</div>
	{/if}
</Modal>

<style>
	.muted { color: var(--c-text-muted); font-size: 13px; padding: 12px 0; }
	.form, .preview { display: flex; flex-direction: column; gap: 12px; }
	.field { display: flex; flex-direction: column; gap: 5px; }
	.field-row { display: flex; align-items: center; justify-content: space-between; }
	.link-add {
		background: rgba(21, 147, 90, 0.1);
		color: #15935a;
		border: 1px solid rgba(21, 147, 90, 0.3);
		border-radius: 8px;
		padding: 3px 9px;
		font-size: 11.5px;
		font-weight: 700;
		cursor: pointer;
	}
	.new-iuran-card {
		border: 1px dashed #15935a;
		border-radius: 12px;
		padding: 12px;
		background: rgba(21, 147, 90, 0.04);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.ni-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 12.5px;
		font-weight: 800;
		color: var(--c-text);
	}
	.ni-tabs { display: flex; gap: 6px; }
	.ni-tabs button {
		padding: 4px 9px;
		border-radius: 7px;
		border: 1px solid var(--c-border, #d8ded9);
		background: transparent;
		font-size: 11.5px;
		font-weight: 700;
		cursor: pointer;
		color: var(--c-text);
	}
	.ni-tabs button.active {
		background: #15935a;
		border-color: #15935a;
		color: #fff;
	}
	.ni-actions { display: flex; justify-content: flex-end; }
	label, .lbl { font-size: 12px; font-weight: 700; color: var(--c-text-muted); }
	select, input[type='number'], input[type='date'], input[type='text'] {
		border: 1px solid var(--c-border, #d8ded9);
		border-radius: 10px;
		padding: 9px 11px;
		font-size: 13px;
		background: var(--c-bg, #fff);
		color: var(--c-text);
	}
	.grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
	.seg { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.seg button {
		padding: 9px 10px;
		border-radius: 10px;
		border: 1px solid var(--c-border, #d8ded9);
		background: transparent;
		font-size: 13px;
		font-weight: 600;
		color: var(--c-text);
		cursor: pointer;
	}
	.seg button.active {
		background: #15935a;
		border-color: #15935a;
		color: #fff;
	}
	.picker {
		border: 1px solid var(--c-border, #d8ded9);
		border-radius: 12px;
		padding: 10px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.picker-bar { display: flex; gap: 6px; align-items: center; }
	.picker-bar input { flex: 1; }
	.mini {
		padding: 7px 10px;
		font-size: 12px;
		border-radius: 8px;
		border: 1px solid var(--c-border, #d8ded9);
		background: transparent;
		cursor: pointer;
	}
	.picker-list {
		max-height: 180px;
		overflow-y: auto;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
		gap: 6px;
	}
	.picker-item {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		font-weight: 500;
		color: var(--c-text);
		padding: 4px 6px;
		border-radius: 8px;
		background: rgba(21, 147, 90, 0.04);
		cursor: pointer;
	}
	.rm { font-weight: 800; }
	.nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
	.tag-nokeb {
		font-size: 10px;
		padding: 1px 5px;
		border-radius: 6px;
		background: #fef3c7;
		color: #92400e;
	}
	.checks-inline { display: flex; flex-wrap: wrap; gap: 12px; }
	.opts { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
	.chk {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 12.5px;
		font-weight: 500;
		color: var(--c-text);
		cursor: pointer;
	}
	.sum-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 10px 12px;
		border-radius: 12px;
		background: rgba(21, 147, 90, 0.08);
	}
	.badge { font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 8px; }
	.b-new { background: #dcfce7; color: #166534; }
	.b-upd { background: #dbeafe; color: #1e40af; }
	.b-skip { background: #f3f4f6; color: #4b5563; }
	.sum-total { margin-left: auto; font-size: 13px; font-weight: 800; color: var(--c-text); }
	.search-prev { width: 100%; }
	.tbl-wrap {
		max-height: 46vh;
		overflow: auto;
		border: 1px solid var(--c-border, #d8ded9);
		border-radius: 12px;
	}
	table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
	th, td { padding: 7px 8px; border-bottom: 1px solid var(--c-border, #ecefed); text-align: left; }
	th { position: sticky; top: 0; background: var(--c-surface); font-size: 11px; color: var(--c-text-muted); }
	tr.is-skip { opacity: 0.55; }
	.w-name { font-weight: 600; color: var(--c-text); }
	.w-meta { font-size: 11px; color: var(--c-text-muted); }
	.pill { font-size: 10.5px; font-weight: 700; padding: 2px 7px; border-radius: 999px; white-space: nowrap; }
	.p-new { background: #dcfce7; color: #166534; }
	.p-upd { background: #dbeafe; color: #1e40af; }
	.p-skip { background: #f3f4f6; color: #4b5563; }
	.in-num { width: 105px; padding: 5px 7px !important; font-size: 12px !important; }
	.in-date { width: 130px; padding: 5px 7px !important; font-size: 12px !important; }
	.actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 4px; }
	.btn-sec {
		padding: 10px 14px;
		border-radius: 10px;
		border: 1px solid var(--c-border, #d8ded9);
		background: transparent;
		color: var(--c-text);
		font-weight: 700;
		font-size: 13px;
		cursor: pointer;
	}
	.btn-pri {
		padding: 10px 16px;
		border-radius: 10px;
		border: none;
		background: #15935a;
		color: #fff;
		font-weight: 700;
		font-size: 13px;
		cursor: pointer;
	}
	.btn-pri:disabled, .btn-sec:disabled { opacity: 0.5; cursor: not-allowed; }
</style>
