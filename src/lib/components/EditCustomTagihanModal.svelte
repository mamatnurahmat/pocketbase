<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import { fmtRupiah, toast } from '$lib/ui';
	import type { Tagihan } from '$lib/types';
	import { updateCustomTagihan } from '$lib/tagihan';

	let {
		target = $bindable<Tagihan | null>(null),
		onSuccess
	}: {
		target?: Tagihan | null;
		onSuccess?: () => void;
	} = $props();

	let nominal = $state(0);
	let jatuhTempo = $state('');
	let statusPembayaran = $state('Belum Dibayar');
	let allowPaidOverride = $state(false);
	let saving = $state(false);

	$effect(() => {
		if (target) {
			nominal = target.nominal || 0;
			jatuhTempo = (target.jatuh_tempo || '').slice(0, 10);
			statusPembayaran = target.status_pembayaran || 'Belum Dibayar';
			allowPaidOverride = false;
		}
	});

	async function save() {
		if (!target) return;
		saving = true;
		try {
			const res = await updateCustomTagihan({
				items: [
					{
						tagihan_id: target.id,
						nominal: Number(nominal),
						jatuh_tempo: jatuhTempo,
						status_pembayaran: statusPembayaran
					}
				],
				allow_paid_override: allowPaidOverride
			});
			if (res.rejected_count > 0) {
				toast(res.rejected[0]?.error || 'Perubahan ditolak.', 'err');
				return;
			}
			toast('Tagihan berhasil diperbarui.', 'ok');
			target = null;
			onSuccess?.();
		} catch (e) {
			toast(e instanceof Error ? e.message : 'Gagal menyimpan perubahan.', 'err');
		} finally {
			saving = false;
		}
	}
</script>

<Modal
	open={target !== null}
	title="Edit Custom Tagihan"
	maxWidth={420}
	onClose={() => (target = null)}
>
	{#if target}
		{@const w = target.expand?.warga}
		{@const iu = target.expand?.iuran}
		<div class="box">
			<div class="meta">
				<b>{w?.no_rumah || '-'}</b> · {w?.expand?.user?.name || 'Warga'} — {iu?.kode || '-'}
			</div>
			<div class="sub">Nominal saat ini: {fmtRupiah(target.nominal || 0)} ({target.status_pembayaran})</div>

			<div class="field">
				<label for="ed-nom">Nominal Custom (Rp)</label>
				<input id="ed-nom" type="number" min="0" step="1000" bind:value={nominal} />
			</div>

			<div class="field">
				<label for="ed-jt">Jatuh Tempo</label>
				<input id="ed-jt" type="date" bind:value={jatuhTempo} />
			</div>

			<div class="field">
				<label for="ed-st">Status Pembayaran</label>
				<select id="ed-st" bind:value={statusPembayaran}>
					<option value="Belum Dibayar">Belum Dibayar</option>
					<option value="Menunggu Konfirmasi">Menunggu Konfirmasi</option>
					<option value="Lunas">Lunas</option>
				</select>
			</div>

			{#if target.status_pembayaran === 'Lunas'}
				<label class="warn">
					<input type="checkbox" bind:checked={allowPaidOverride} />
					<span>Tagihan ini sudah <b>Lunas</b>. Centang untuk memaksa perubahan.</span>
				</label>
			{/if}

			<div class="actions">
				<button type="button" class="btn-sec" onclick={() => (target = null)} disabled={saving}>
					Batal
				</button>
				<button
					type="button"
					class="btn-pri"
					onclick={save}
					disabled={saving || (target.status_pembayaran === 'Lunas' && !allowPaidOverride)}
				>
					{saving ? 'Menyimpan…' : 'Simpan Perubahan'}
				</button>
			</div>
		</div>
	{/if}
</Modal>

<style>
	.box { display: flex; flex-direction: column; gap: 12px; }
	.meta { font-size: 13.5px; color: var(--c-text); }
	.sub { font-size: 12px; color: var(--c-text-muted); margin-top: -6px; }
	.field { display: flex; flex-direction: column; gap: 5px; }
	label { font-size: 12px; font-weight: 700; color: var(--c-text-muted); }
	input[type='number'], input[type='date'], select {
		border: 1px solid var(--c-border, #d8ded9);
		border-radius: 10px;
		padding: 9px 11px;
		font-size: 13px;
		background: var(--c-bg, #fff);
		color: var(--c-text);
	}
	.warn {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 9px 10px;
		border-radius: 10px;
		background: #fef3c7;
		color: #92400e;
		font-size: 12px;
		font-weight: 500;
		cursor: pointer;
	}
	.actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 6px; }
	.btn-sec {
		padding: 9px 14px;
		border-radius: 10px;
		border: 1px solid var(--c-border, #d8ded9);
		background: transparent;
		color: var(--c-text);
		font-weight: 700;
		font-size: 13px;
		cursor: pointer;
	}
	.btn-pri {
		padding: 9px 16px;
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
