<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import '../app.css';

	import { authValid, isPengurus, isScurity, logout } from '$lib/auth';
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
		if ($isPengurus === false && (path === '/mutasi' || path.startsWith('/mutasi/') || path === '/rekon' || path.startsWith('/rekon/'))) {
			goto('/dashboard', { replaceState: true });
		}
	});

	const allItems = [
		{ label: 'Beranda', href: '/dashboard', icon: 'home' },
		{ label: 'Iuran', href: '/tagihan', icon: 'bill', role: 'all' },
		{ label: 'Lapor', href: '/lapor', icon: 'chat', role: 'all' },
		{ label: 'Siteplan', href: '/map', icon: 'map', role: 'all' },
		{ label: 'Lap. Warga', href: '/laporan-warga', icon: 'note', role: 'nonScurity' },
		{ label: 'Warga', href: '/warga', icon: 'people', role: 'all' },
		{ label: 'Mutasi', href: '/mutasi', icon: 'list', role: 'pengurus' },
		{ label: 'Rekonsiliasi', href: '/rekon', icon: 'reconcile', role: 'pengurus' },
		{ label: 'Pembayaran', href: '/payout', icon: 'plus-circle', role: 'pengurus' },
		{ label: 'Notifikasi', href: '/notifikasi', icon: 'bell', role: 'all' },
		{ label: 'Profil', href: '/profil', icon: 'user', role: 'all' }
	];

	function iconSvg(name: string): string {
		const paths: Record<string, string> = {
			home: '<path d="M3 10.8 12 3l9 7.8"/><path d="M5.5 9.5V21h13V9.5M9.5 21v-6h5v6"/>',
			bill: '<path d="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21V3Z"/><path d="M8 8h8M8 12h8M8 16h4"/>',
			chat: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4h0A2.5 2.5 0 0 1 4 12.5v-7Z"/><path d="M8 8h8M8 11h5"/>',
			map: '<path d="m9 18-6 3V6l6-3 6 3 6-3v15l-6 3-6-3Z"/><path d="M9 3v15M15 6v15"/>',
			note: '<path d="M5 3h14v18H5z"/><path d="M8 7h8M8 11h8M8 15h5"/>',
			people: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3.5 20a5.5 5.5 0 0 1 11 0M15 15.5a4.5 4.5 0 0 1 5.5 4.5"/>',
			list: '<path d="M5 5h14M5 12h14M5 19h14"/><circle cx="3" cy="5" r=".7"/><circle cx="3" cy="12" r=".7"/><circle cx="3" cy="19" r=".7"/>',
			reconcile: '<path d="M4 7h12M4 7l3-3M4 7l3 3M20 17H8m12 0-3-3m3 3-3 3"/><path d="M7 13h4M13 11h4"/>',
			'plus-circle': '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
			bell: '<path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4"/>',
			user: '<circle cx="12" cy="8" r="3.5"/><path d="M4 21a8 8 0 0 1 16 0"/>'
		};
		return `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.home}</svg>`;
	}

	// Halaman Upload Bukti (/iuran), Lampiran (/lampiran), dan
	// Laporan Scurity (/laporan-scurity) sengaja dihilangkan dari navigasi.
	// Mutasi dan Rekon CSV tampil hanya untuk pengurus.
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

	function isActive(href: string): boolean {
		const path = $page.url.pathname;
		if (href === '/dashboard') return path === '/dashboard';
		// Highlight parent menu juga saat berada di sub-route
		// (mis. `/riwayat/:walletId` → tab "Mutasi"/"Riwayat" nanti).
		return path === href || path.startsWith(href + '/');
	}
</script>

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
						title={it.label}
						class="side-item"
						class:active={isActive(it.href)}
					>
						{@html iconSvg(it.icon)}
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
						{@html iconSvg(it.icon)}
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

	:global(.nav-icon) { width: 20px; height: 20px; flex: 0 0 20px; }
	:global(.side-item .nav-icon) { opacity: 0.78; }
	:global(.side-item.active .nav-icon) { opacity: 1; }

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
		gap: 3px;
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
