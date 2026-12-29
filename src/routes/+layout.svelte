<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import '../app.css';

	import { authValid, isPengurus, isScurity, logout } from '$lib/auth';
	import { isDevMode } from '$lib/pb';
	import { viewMode } from '$lib/viewMode';
	import { locked, installIdle, loadPin } from '$lib/idle';
	import PinLock from '$lib/components/PinLock.svelte';
	import Toasts from '$lib/components/Toasts.svelte';

	let { children } = $props();

	onMount(() => {
		viewMode.init();
		const cleanup = installIdle();
		if ($authValid) void loadPin();
		return cleanup;
	});

	// Route guard sederhana — redirect ke /login kalau belum auth (kecuali di /login).
	$effect(() => {
		const path = $page.url.pathname;
		if (path === '/login' || path === '/') return;
		if (!$authValid) {
			goto('/login', { replaceState: true });
		}
	});

	const allItems = [
		{ label: 'Beranda', href: '/dashboard', icon: 'home' },
		{ label: 'Tagihan', href: '/tagihan', icon: 'bill', role: 'all' },
		{ label: 'Lapor', href: '/lapor', icon: 'chat', role: 'all' },
		{ label: 'Siteplan', href: '/map', icon: 'map', role: 'all' },
		{ label: 'Lap. Warga', href: '/laporan-warga', icon: 'note', role: 'nonScurity' },
		{ label: 'Warga', href: '/warga', icon: 'people', role: 'all' },
		{ label: 'Mutasi', href: '/mutasi', icon: 'list', role: 'all' },
		{ label: 'Pembayaran', href: '/payout', icon: 'plus-circle', role: 'pengurus' },
		{ label: 'Notifikasi', href: '/notifikasi', icon: 'bell', role: 'all' },
		{ label: 'Profil', href: '/profil', icon: 'user', role: 'all' }
	];

	// Halaman Upload Bukti (/iuran), Lampiran (/lampiran), Rekon (/rekon), dan
	// Laporan Scurity (/laporan-scurity) sengaja dihilangkan dari navigasi.
	// Route-nya tetap ada supaya URL direct tidak 404, tapi tidak ada link ke sana.

	const scurityAllowed = new Set(['/dashboard', '/lapor', '/warga', '/profil', '/map']);

	function visibleItems(pengurus: boolean, scurity: boolean) {
		return allItems.filter((it) => {
			if (scurity) return scurityAllowed.has(it.href);
			if (it.role === 'pengurus' && !pengurus) return false;
			return true;
		});
	}

	const items = $derived(visibleItems($isPengurus, $isScurity));

	const bottomPaths = new Set(['/dashboard', '/tagihan', '/payout', '/lapor', '/profil']);
	const bottomScurity = new Set(['/dashboard', '/lapor', '/warga', '/profil']);

	const bottomItems = $derived(
		$isScurity
			? allItems.filter((i) => bottomScurity.has(i.href))
			: allItems.filter(
					(i) => bottomPaths.has(i.href) && (i.role !== 'pengurus' || $isPengurus)
				)
	);

	const isAuthPage = $derived($page.url.pathname === '/login' || $page.url.pathname === '/');
	const isImmersive = $derived($page.url.pathname.startsWith('/map'));
	const isDesktop = $derived($viewMode === 'desktop');
	const showChrome = $derived(!isAuthPage && $authValid && !isImmersive);
	const devActive = isDevMode();

	function isActive(href: string): boolean {
		const path = $page.url.pathname;
		if (href === '/dashboard') return path === '/dashboard';
		// Highlight parent menu juga saat berada di sub-route
		// (mis. `/riwayat/:walletId` → tab "Mutasi"/"Riwayat" nanti).
		return path === href || path.startsWith(href + '/');
	}
</script>

{#snippet navIcon(name: string, size = 21)}
	{#if name === 'home'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M3 10.5L12 3l9 7.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<path d="M5 9.5V20h14V9.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<path d="M9.5 20v-5.5h5V20" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
		</svg>
	{:else if name === 'bill'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M6 3h12a1 1 0 011 1v17l-3-2-2 2-2-2-2 2-2-2-3 2V4a1 1 0 011-1z" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<path d="M9 8h6M9 12h6M9 16h4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
		</svg>
	{:else if name === 'chat'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M21 11.5a8.5 8.5 0 01-12.3 7.6L3 20.5l1.5-5A8.5 8.5 0 1121 11.5z" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
		</svg>
	{:else if name === 'map'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M9 18l-6 3V6l6-3 6 3 6-3v15l-6 3-6-3z" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<path d="M9 3v15M15 6v15" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
		</svg>
	{:else if name === 'note'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<rect x="4" y="3" width="16" height="18" rx="2.5" stroke="currentColor" stroke-width="1.9" />
			<path d="M8 8h8M8 12h8M8 16h5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
		</svg>
	{:else if name === 'people'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M16 20v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<circle cx="9" cy="7" r="3.5" stroke="currentColor" stroke-width="1.9" />
			<path d="M22 20v-2a4 4 0 00-3-3.85M15.5 3.6a3.5 3.5 0 010 6.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
		</svg>
	{:else if name === 'list'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
		</svg>
	{:else if name === 'plus-circle'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.9" />
			<path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
		</svg>
	{:else if name === 'bell'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<path d="M10.3 20a2 2 0 003.4 0" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
		</svg>
	{:else if name === 'user'}
		<svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
			<path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />
			<circle cx="12" cy="7" r="4" stroke="currentColor" stroke-width="1.9" />
		</svg>
	{/if}
{/snippet}

<div class="shell" class:desktop={isDesktop} class:immersive={isImmersive}>
	{#if showChrome && isDesktop}
		<aside class="sidebar">
			<div class="brand">
				<svg width="26" height="26" viewBox="0 0 24 24" fill="none">
					<path d="M3 11.5L12 4l9 7.5" stroke="#15935A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
					<path d="M5 10.5V20h14v-9.5" stroke="#15935A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
					<path d="M10 20v-5h4v5" stroke="#15935A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
				</svg>
				<span>Warga P2S</span>
			</div>
			<nav class="side-nav">
				{#each items as it (it.href)}
					<a
						href={it.href}
						class="side-item"
						class:active={isActive(it.href)}
					>
						<span class="side-ico">{@render navIcon(it.icon, 18)}</span>
						<span>{it.label}</span>
					</a>
				{/each}
			</nav>
			<button class="logout" onclick={() => { logout(); goto('/login'); }}>
				Keluar
			</button>
		</aside>
	{/if}

	<main class="main" data-appscroll>
		{@render children()}

		{#if showChrome && !isDesktop}
			<nav class="bottom-nav">
				{#each bottomItems as it (it.href)}
					<a
						href={it.href}
						class="nav-item"
						class:active={isActive(it.href)}
					>
						<span class="nav-ico">{@render navIcon(it.icon, 21)}</span>
						<span class="nav-label">{it.label}</span>
					</a>
				{/each}
			</nav>
		{/if}
	</main>

	{#if $locked && $authValid && !isAuthPage}
		<PinLock />
	{/if}

	<Toasts />

	{#if devActive && $authValid && !isAuthPage}
		<a
			href="/profil"
			class="dev-badge"
			title="Mode Dev aktif — semua transaksi memakai koleksi dev_*. Ketuk untuk ubah di Profil."
		>
			<span class="dev-dot" aria-hidden="true"></span>
			<span class="dev-txt">DEV MODE</span>
			<span class="dev-sub">dev_*</span>
		</a>
	{/if}

	<div class="build-marker">Build: {__BUILD_TIME__}</div>

	<!-- Viewmode toggle (kecil, pojok kanan bawah, hanya di desktop untuk preview) -->
	{#if !isAuthPage && $authValid && !isImmersive}
		<div class="vm-toggle">
			<button
				class:active={$viewMode === 'phone'}
				onclick={() => viewMode.setMode('phone')}
			>
				Ponsel
			</button>
			<button
				class:active={$viewMode === 'desktop'}
				onclick={() => viewMode.setMode('desktop')}
			>
				Desktop
			</button>
		</div>
	{/if}
</div>

<style>
	.shell {
		min-height: 100vh;
		min-height: 100dvh;
		display: flex;
	}

	.sidebar {
		width: 240px;
		flex-shrink: 0;
		background: var(--c-surface);
		border-right: 1px solid var(--c-border);
		padding: 20px 14px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 10px 16px;
		font-size: 16px;
		font-weight: 800;
	}

	.side-nav {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1;
	}

	.side-item {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 12px;
		border-radius: 12px;
		font-size: 14px;
		font-weight: 600;
		color: var(--c-text-muted);
	}

	.side-item:hover {
		background: var(--c-bg);
		color: var(--c-text);
	}

	.side-item.active {
		background: var(--c-primary-soft);
		color: var(--c-primary-dark);
	}

	.side-item .side-ico {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
	}

	.nav-ico {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		line-height: 1;
	}

	.logout {
		margin-top: auto;
		padding: 10px;
		border: 1.5px solid var(--c-red-bg);
		background: var(--c-red-bg);
		color: var(--c-red);
		border-radius: 12px;
		font-size: 13.5px;
		font-weight: 700;
	}

	.main {
		flex: 1;
		min-width: 0;
		overflow-y: auto;
		padding-bottom: 84px;
	}

	.shell.desktop .main {
		padding-bottom: 40px;
	}

	.shell.immersive .main {
		padding-bottom: 0;
		overflow: hidden;
	}

	.bottom-nav {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		display: flex;
		background: var(--c-surface);
		border-top: 1px solid var(--c-border-light);
		padding: 8px 6px calc(14px + env(safe-area-inset-bottom, 8px));
		z-index: 100;
	}

	.nav-item {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 6px 0;
		color: var(--c-text-subtle);
	}

	.nav-item.active {
		color: var(--c-primary);
	}

	.nav-label {
		font-size: 11px;
		font-weight: 700;
	}

	.dev-badge {
		position: fixed;
		top: calc(env(safe-area-inset-top, 0px) + 8px);
		left: 8px;
		z-index: 950;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px 4px 8px;
		border-radius: 999px;
		background: rgba(180, 83, 9, 0.94);
		color: #fffbeb;
		border: 1px solid rgba(252, 211, 77, 0.65);
		box-shadow: 0 4px 14px rgba(15, 26, 20, 0.25);
		backdrop-filter: blur(6px);
		text-decoration: none;
		line-height: 1;
	}

	.dev-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: #fde047;
		box-shadow: 0 0 0 2px rgba(253, 224, 71, 0.35);
		flex: none;
	}

	.dev-txt {
		font-size: 10.5px;
		font-weight: 800;
		letter-spacing: 0.04em;
	}

	.dev-sub {
		font-family: ui-monospace, monospace;
		font-size: 9.5px;
		font-weight: 700;
		background: rgba(0, 0, 0, 0.22);
		color: #fef3c7;
		padding: 2px 5px;
		border-radius: 999px;
	}

	.build-marker {
		position: fixed;
		right: 6px;
		bottom: 2px;
		font-size: 9px;
		color: var(--c-text-subtle);
		opacity: 0.55;
		pointer-events: none;
		z-index: 5;
	}

	.vm-toggle {
		position: fixed;
		bottom: 90px;
		right: 16px;
		display: none;
		background: var(--c-dark);
		border-radius: 20px;
		padding: 4px;
		gap: 2px;
		z-index: 200;
		box-shadow: 0 6px 24px rgba(15, 26, 20, 0.35);
	}

	@media (min-width: 768px) {
		.vm-toggle {
			display: flex;
		}
	}

	.vm-toggle button {
		background: transparent;
		border: none;
		color: rgba(255, 255, 255, 0.55);
		font-size: 11px;
		font-weight: 700;
		padding: 6px 12px;
		border-radius: 16px;
	}

	.vm-toggle button.active {
		background: var(--c-primary);
		color: #fff;
	}
</style>
