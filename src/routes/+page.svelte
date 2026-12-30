<script>
	import { onMount, onDestroy, tick } from 'svelte';
	import { PROFILES, DEFAULT_PROFILE } from '$lib/lab/profiles.js';
	import { createVM } from '$lib/lab/vm.js';
	import { formatBytes, formatDuration, fitColumns } from '$lib/lab/format.js';
	import '@xterm/xterm/css/xterm.css';

	let profileId = DEFAULT_PROFILE;
	let status = 'arrêté'; // arrêté | démarrage | actif | erreur
	let activeView = 'graphique';
	let vm = null;
	let term = null;
	let termReady = false;
	let fitAddon = null;
	let stageEl;
	let consoleEl;
	let resizeObserver = null;
	let canvasEl;
	let fileInputEl;
	let statsTimer = 0;
	let logs = [];
	let imports = [];
	let memory = null;
	let storage = { usage: null, quota: null };
	let cpu = 0;
	let uptime = 0;
	let processCount = 0;
	let dragOver = false;
	let bootError = '';

	$: profile = PROFILES[profileId];

	function log(level, text) {
		const d = new Date();
		const time = d.toTimeString().slice(0, 8);
		logs = [...logs.slice(-99), { level, text, time }];
	}

	function refreshStats() {
		if (!vm || !vm.running) return;
		memory = vm.memoryInfo();
		cpu = vm.cpuPercent;
		uptime = vm.uptimeMs;
		processCount = vm.processCount;
		vm.storageEstimate().then((s) => { storage = s; });
	}

	// FitAddon mesure la largeur de la barre de défilement une seule fois, parfois avant
	// qu'elle n'apparaisse : les derniers caractères ([ ok ]) passaient alors sous la barre.
	// On corrige empiriquement en comparant la largeur réellement rendue à la zone visible.
	function fitTerminal() {
		if (!term || !fitAddon) return;
		fitAddon.fit();
		const vp = consoleEl && consoleEl.querySelector('.xterm-viewport');
		const screen = consoleEl && consoleEl.querySelector('.xterm-screen');
		if (!vp || !screen || !term.cols) return;
		const cols = fitColumns({
			screenWidth: screen.offsetWidth,
			viewportWidth: vp.clientWidth,
			cols: term.cols
		});
		if (cols !== term.cols) term.resize(cols, term.rows);
	}

	async function initTerminal() {
		const { Terminal } = await import('@xterm/xterm');
		const { FitAddon } = await import('@xterm/addon-fit');
		term = new Terminal({
			cursorBlink: false,
			convertEol: true,
			fontFamily: 'Consolas, "Lucida Console", monospace',
			fontSize: 13,
			fontWeight: 400,
			scrollback: 1000,
			theme: { background: '#101419', foreground: '#dce3ec' }
		});
		fitAddon = new FitAddon();
		term.loadAddon(fitAddon);
		term.open(consoleEl);
		fitTerminal();
		term.focus();
	}

	onMount(async () => {
		const saved = sessionStorage.getItem('boitier_lab_profile');
		if (saved && PROFILES[saved]) profileId = saved;
		activeView = PROFILES[profileId].needsDisplay ? 'graphique' : 'terminal';

		const afterStop = sessionStorage.getItem('boitier_lab_after_stop');
		if (afterStop) {
			sessionStorage.removeItem('boitier_lab_after_stop');
			log('info', 'Arrêt confirmé : la mémoire WebAssembly a été libérée par le navigateur.');
		} else {
			log('info', 'Prêt. Cliquez sur « Démarrer Linux » pour lancer l’environnement.');
		}

		await initTerminal();
		termReady = true;
		resizeObserver = new ResizeObserver(() => {
			fitTerminal();
			if (vm) vm.setScreenSize();
		});
		resizeObserver.observe(stageEl);
	});

	onDestroy(() => {
		if (resizeObserver) resizeObserver.disconnect();
		if (statsTimer) clearInterval(statsTimer);
		if (vm) vm.stop();
	});

	function setView(view) {
		activeView = view;
		if (view === 'graphique' && vm) {
			// Le canvas a maintenant des dimensions réelles.
			requestAnimationFrame(() => vm && vm.setScreenSize());
		}
		if (view === 'terminal' && term) {
			// Recalcule le nombre de colonnes une fois le terminal visible :
			// sinon la barre de défilement masque les derniers caractères ([ ok ]).
			requestAnimationFrame(fitTerminal);
			term.focus();
		}
	}

	function changeProfile() {
		if (status === 'actif' || status === 'démarrage') return;
		activeView = PROFILES[profileId].needsDisplay ? 'graphique' : 'terminal';
		sessionStorage.setItem('boitier_lab_profile', profileId);
		log('info', `Profil sélectionné : ${PROFILES[profileId].label}.`);
	}

	async function start() {
		// vm est null au premier démarrage : on bloque seulement si une VM existe déjà,
		// si le démarrage est en cours, ou si le terminal n'est pas encore initialisé.
		if (vm || !termReady || status === 'démarrage' || status === 'actif') return;
		bootError = '';
		status = 'démarrage';
		activeView = 'terminal';
		await tick();
		fitTerminal();
		vm = createVM({
			profile,
			term,
			canvas: canvasEl,
			onEvent: ({ level, text }) => {
				log(level, text);
				if (level === 'error') {
					bootError = text;
					status = 'erreur';
				}
			},
			onReady: () => {
				term.focus();
			},
			onActivateConsole: (vt) => {
				if (vt === 7 && profile.needsDisplay) {
					setView('graphique');
					log('info', 'Affichage X11 actif (VT7).');
				}
			}
		});
		try {
			await vm.start();
			if (status === 'erreur') {
				vm.stop();
				vm = null;
				return;
			}
			status = 'actif';
			statsTimer = setInterval(refreshStats, 2000);
			refreshStats();
			requestAnimationFrame(fitTerminal);
			term.focus();
		} catch (e) {
			status = 'erreur';
			bootError = e && e.message ? e.message : String(e);
			log('error', `Démarrage interrompu : ${bootError}`);
			vm.stop();
			vm = null;
		}
	}

	function stop() {
		if (!vm) return;
		if (statsTimer) {
			clearInterval(statsTimer);
			statsTimer = 0;
		}
		vm.stop();
		status = 'arrêté';
		bootError = '';
		memory = null;
		storage = { usage: null, quota: null };
		imports = [];
		// Rechargement propre : garantit la libération de toute la mémoire WebAssembly.
		sessionStorage.setItem('boitier_lab_after_stop', '1');
		location.reload();
	}

	async function clearDiskCache() {
		if (status === 'actif' || status === 'démarrage') {
			log('error', 'Arrêtez Linux avant d’effacer le cache disque.');
			return;
		}
		if (!confirm('Effacer les modifications enregistrées dans le cache disque de ce profil ?')) return;
		try {
			// Ne pas affecter vm : une VM non démarrée bloquerait sinon le premier lancement.
			let helper = vm;
			if (!helper) {
				const { createVM: makeVM } = await import('$lib/lab/vm.js');
				helper = makeVM({ profile, term, canvas: canvasEl, onEvent: ({ level, text }) => log(level, text) });
			}
			await helper.resetDisk();
			storage = await helper.storageEstimate();
		} catch (e) {
			log('error', `Effacement du cache impossible : ${String(e)}`);
		}
	}

	async function handleFiles(files) {
		if (!files || !files.length) return;
		for (const file of files) {
			try {
				const res = await vm.importFile(file);
				imports = [...imports, res];
				log('ok', `Transféré : ${file.name} → ${res.dest} (${formatBytes(res.size)})`);
			} catch (e) {
				log('error', `Transfert de ${file.name} : ${String(e)}`);
			}
		}
		if (fileInputEl) fileInputEl.value = '';
	}

	function onFileChange(e) {
		handleFiles(e.target.files);
	}

	function onDrop(e) {
		e.preventDefault();
		dragOver = false;
		if (status !== 'actif') {
			log('error', 'Démarrez Linux avant de transférer un fichier.');
			return;
		}
		handleFiles(e.dataTransfer.files);
	}

	function runCommand(cmd) {
		if (status !== 'actif') return;
		try {
			vm.sendCommand(cmd);
			log('info', `Commande envoyée au terminal : ${cmd}`);
			setView('terminal');
		} catch (e) {
			log('error', String(e));
		}
	}

	const DISPLAY_PREFIX = 'export DISPLAY=$(ls /tmp/.X11-unix | sed "s/^X/:/" | head -1); ';
	const quickCommands = [
		{ label: 'uname -a', cmd: 'uname -a' },
		{ label: 'xterm (fenêtre X11)', cmd: DISPLAY_PREFIX + 'xterm &', graphique: true },
		{ label: 'pcmanfm (fichiers)', cmd: DISPLAY_PREFIX + 'pcmanfm &', graphique: true },
		{ label: 'ls /home/user', cmd: 'ls -la /home/user' }
	];
</script>

<div class="app">
	<header class="topbar">
		<div class="brand">
			<div class="brand-title">BOITIER LINUX TEST LAB</div>
			<div class="brand-sub">Prototype 1 · Moteur WebVM / CheerpX · Dell OptiPlex 780</div>
		</div>
		<div class="controls">
			<label class="profile-pick">
				<span>Image</span>
				<select bind:value={profileId} on:change={changeProfile} disabled={status === 'actif' || status === 'démarrage'}>
					{#each Object.values(PROFILES) as p}
						<option value={p.id}>{p.label}</option>
					{/each}
				</select>
			</label>
			<span class="badge badge-{status}">{status}</span>
			<button class="btn btn-primary" on:click={start} disabled={!termReady || status === 'actif' || status === 'démarrage'}>
				Démarrer Linux
			</button>
			<button class="btn btn-danger" on:click={stop} disabled={status === 'arrêté'}>
				Arrêter
			</button>
		</div>
	</header>

	<div class="workspace">
		<section class="stage">
			<div class="stage-bar">
				<div class="tabs">
					{#if profile.needsDisplay}
						<button class="tab" class:active={activeView === 'graphique'} on:click={() => setView('graphique')}>
							Fenêtre graphique
						</button>
					{/if}
					<button class="tab" class:active={activeView === 'terminal'} on:click={() => setView('terminal')}>
						Terminal Linux
					</button>
				</div>
				<div class="stage-hint">
					{#if status === 'démarrage'}Initialisation de Linux (image diffusée par blocs)…{/if}
					{#if status === 'actif' && activeView === 'graphique'}Cliquez dans la fenêtre pour interagir (clics, menus, saisie).{/if}
					{#if status === 'actif' && activeView === 'terminal' && profile.needsDisplay}Alpine : user / password (root / password) · Alt+Tab : console ↔ bureau i3{/if}
				</div>
			</div>

			<div class="stage-body" bind:this={stageEl}>
				{#if profile.needsDisplay}
					<!-- Le canvas reste dimensionné en permanence : CheerpX exige setKmsCanvas avant le démarrage de Xorg. -->
					<canvas bind:this={canvasEl} class="display" width="1024" height="768"></canvas>
				{/if}
				<div class="console" class:hidden={activeView !== 'terminal'} bind:this={consoleEl}></div>
				{#if status === 'arrêté' || status === 'erreur'}
					<div class="overlay">
						<h2>{status === 'erreur' ? 'Échec du démarrage' : 'Environnement arrêté'}</h2>
						<p>{bootError || 'Aucun processus Linux n’est en cours : la mémoire et le processeur ne sont pas sollicités.'}</p>
						{#if status === 'arrêté'}
							<button class="btn btn-primary" on:click={start} disabled={!termReady}>Démarrer Linux</button>
						{/if}
					</div>
				{/if}
			</div>
		</section>

		<aside class="sidebar">
			<div class="card">
				<h3>État et ressources</h3>
				<dl class="stats">
					<div><dt>Environnement</dt><dd>{status}</dd></div>
					<div><dt>Temps de session</dt><dd>{formatDuration(uptime)}</dd></div>
					<div><dt>Processus lancés</dt><dd>{status === 'actif' ? processCount : '—'}</dd></div>
					<div><dt>Activité CPU (VM)</dt><dd>{status === 'actif' ? cpu + ' %' : '—'}</dd></div>
					<div><dt>Mémoire JS (Edge)</dt><dd>{memory ? formatBytes(memory.used) : '—'}</dd></div>
					<div><dt>Cache disque (Edge)</dt><dd>{storage.usage !== null ? formatBytes(storage.usage) : '—'}</dd></div>
				</dl>
				<p class="note">La mémoire JS n’est qu’un indicateur partiel : Edge n’expose pas la mémoire WebAssembly de la VM. Le cache disque correspond aux blocs modifiés conservés dans le profil Edge.</p>
				<button class="link-btn" on:click={clearDiskCache}>Effacer le cache disque</button>
			</div>

			<div class="card">
				<h3>Commandes de test réelles</h3>
				<p class="note">Envoyées telles quelles au shell Linux.</p>
				<div class="cmd-list">
					{#each quickCommands.filter((c) => !c.graphique || profile.needsDisplay) as c}
						<button class="cmd" disabled={status !== 'actif'} on:click={() => runCommand(c.cmd)}>{c.label}</button>
					{/each}
				</div>
			</div>

			<div class="card">
				<h3>Importer un fichier</h3>
				<p class="note">Transfert réel vers <code>/home/user</code> dans la VM. .deb, AppImage, ZIP, sources : installation non implémentée dans ce prototype (étape 3).</p>
				<div
					class="drop"
					class:over={dragOver}
					on:dragover|preventDefault={() => { dragOver = true; }}
					on:dragleave={() => { dragOver = false; }}
					on:drop={onDrop}
				>
					<input bind:this={fileInputEl} type="file" multiple disabled={status !== 'actif'} on:change={onFileChange} />
					<span>ou glisser un fichier ici</span>
				</div>
				{#if imports.length}
					<ul class="imports">
						{#each imports as f}
							<li>{f.name} <span>{formatBytes(f.size)}</span></li>
						{/each}
					</ul>
				{/if}
			</div>

			<div class="card">
				<h3>Erreurs et résultats</h3>
				<div class="log" role="log" aria-live="polite">
					{#each logs as l}
						<div class="log-line log-{l.level}"><span class="log-time">{l.time}</span> {l.text}</div>
					{/each}
				</div>
			</div>

			<div class="card limits">
				<h3>Limites de compatibilité · Zorin OS 18.2</h3>
				<p>CheerpX n’exécute que des binaires <strong>x86 32 bits (i386)</strong>. Zorin OS Core 18.2 (Ubuntu 24.04) emploie des applications <strong>64 bits</strong> : beaucoup de .deb / AppImage ne démarreront pas ici.</p>
				<p>Pas d’accélération 3D, pas de noyau hôte ni de pilotes Zorin. <strong>Un test réussi ici ne garantit pas le fonctionnement sur Zorin OS</strong> ; un échec ne prouve pas que l’application est défectueuse.</p>
				<p class="credits">Moteur : WebVM (Apache 2.0) / CheerpX Community License · <a href="https://github.com/leaningtech/webvm" target="_blank" rel="noreferrer">leaningtech/webvm</a></p>
			</div>
		</aside>
	</div>
</div>

<style>
	:global(html, body) { height: 100%; margin: 0; }
	:global(body) {
		background: #0c1015;
		color: #e4e9f0;
		font-family: "Segoe UI", system-ui, sans-serif;
		font-size: 13px;
		overflow: hidden;
	}
	* { box-sizing: border-box; }
	.app { height: 100vh; display: flex; flex-direction: column; }
	.topbar {
		height: 58px;
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 0 18px;
		background: #141a22;
		border-bottom: 1px solid #2a3441;
	}
	.brand-title { font-size: 15px; font-weight: 700; letter-spacing: 0.05em; }
	.brand-sub { font-size: 11px; color: #8d9bb0; margin-top: 2px; }
	.controls { display: flex; align-items: center; gap: 10px; }
	.profile-pick { display: flex; align-items: center; gap: 7px; font-size: 12px; color: #9aa8bb; }
	select {
		background: #1d2530;
		color: #e4e9f0;
		border: 1px solid #344152;
		border-radius: 4px;
		padding: 6px 8px;
		font: inherit;
	}
	select:disabled { opacity: 0.55; }
	.badge {
		padding: 4px 10px;
		border-radius: 999px;
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		border: 1px solid #344152;
		background: #1d2530;
		color: #9aa8bb;
	}
	.badge-démarrage { color: #f0c46b; border-color: #6b542b; background: #2b2417; }
	.badge-actif { color: #6fd39a; border-color: #2c6244; background: #15291f; }
	.badge-erreur { color: #f08a8a; border-color: #6b2f2f; background: #2b1717; }
	.btn {
		border: 1px solid #344152;
		border-radius: 4px;
		padding: 7px 13px;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.btn:disabled { opacity: 0.4; cursor: default; }
	.btn-primary { background: #2563b0; border-color: #3677c8; color: #fff; }
	.btn-primary:hover:not(:disabled) { background: #2d73c9; }
	.btn-danger { background: #2a1c20; border-color: #673b42; color: #f0a3a3; }
	.btn-danger:hover:not(:disabled) { background: #3a2328; }
	.workspace { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 320px; }
	.stage { display: flex; flex-direction: column; min-width: 0; min-height: 0; background: #0c1015; }
	.stage-bar {
		height: 38px;
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 12px;
		background: #141a22;
		border-bottom: 1px solid #2a3441;
	}
	.tabs { display: flex; gap: 4px; }
	.tab {
		background: transparent;
		border: 1px solid transparent;
		color: #8d9bb0;
		padding: 5px 11px;
		border-radius: 4px;
		font: inherit;
		cursor: pointer;
	}
	.tab.active { background: #1f2936; border-color: #354458; color: #e4e9f0; }
	.stage-hint { color: #78879c; font-size: 11px; text-align: right; }
	.stage-body { position: relative; flex: 1; min-height: 0; overflow: hidden; }
	.display { position: absolute; inset: 0; width: 100%; height: 100%; display: block; cursor: none; background: #000; }
	.console { position: absolute; inset: 0; z-index: 2; padding: 8px; background: #101419; overflow: hidden; }
	.console.hidden { visibility: hidden; pointer-events: none; }
	/* Barre de défilement xterm assortie au thème : plus de bande blanche à droite. */
	.console :global(.xterm-viewport) { scrollbar-width: thin; scrollbar-color: #3a4757 #101419; }
	.console :global(.xterm-viewport)::-webkit-scrollbar { width: 10px; }
	.console :global(.xterm-viewport)::-webkit-scrollbar-track { background: #101419; }
	.console :global(.xterm-viewport)::-webkit-scrollbar-thumb {
		background: #3a4757;
		border-radius: 5px;
		border: 2px solid #101419;
	}
	.overlay {
		position: absolute;
		z-index: 3;
		inset: 0;
		background: rgba(12, 16, 21, 0.94);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		text-align: center;
		padding: 24px;
	}
	.overlay h2 { margin: 0; font-size: 17px; font-weight: 600; }
	.overlay p { margin: 0; max-width: 520px; color: #9aa8bb; line-height: 1.5; }
	.sidebar {
		border-left: 1px solid #2a3441;
		background: #11161d;
		padding: 12px;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.card { background: #171e27; border: 1px solid #2a3441; border-radius: 6px; padding: 11px 12px; }
	.card h3 { margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.02em; color: #cfd9e6; }
	.note { margin: 6px 0 0; font-size: 11px; color: #8d9bb0; line-height: 1.45; }
	code { color: #9dc7f5; }
	.stats { margin: 0; }
	.stats > div { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; border-bottom: 1px solid #222c38; }
	.stats > div:last-child { border-bottom: none; }
	dt { color: #8d9bb0; }
	dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
	.link-btn {
		margin-top: 8px;
		background: none;
		border: none;
		padding: 0;
		color: #7fb2ee;
		font: inherit;
		font-size: 11px;
		text-decoration: underline;
		cursor: pointer;
	}
	.cmd-list { display: flex; flex-direction: column; gap: 5px; margin-top: 8px; }
	.cmd {
		text-align: left;
		background: #1e2733;
		border: 1px solid #303d4d;
		color: #dce5f0;
		border-radius: 4px;
		padding: 6px 9px;
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}
	.cmd:hover:not(:disabled), .cmd:focus-visible { border-color: #4b76ac; }
	.cmd:disabled { opacity: 0.4; cursor: default; }
	.drop {
		margin-top: 8px;
		border: 1px dashed #3b4a5d;
		border-radius: 4px;
		padding: 10px;
		text-align: center;
		color: #8d9bb0;
		font-size: 11px;
	}
	.drop.over { border-color: #6aa4e8; color: #cfe4ff; }
	.drop input { display: block; width: 100%; margin-bottom: 6px; font-size: 11px; color: #cfd9e6; }
	.drop input:disabled { opacity: 0.4; }
	.imports { list-style: none; margin: 8px 0 0; padding: 0; font-size: 11px; }
	.imports li { display: flex; justify-content: space-between; padding: 3px 0; border-top: 1px solid #222c38; }
	.imports span { color: #8d9bb0; }
	.log {
		height: 150px;
		overflow-y: auto;
		background: #101419;
		border: 1px solid #222c38;
		border-radius: 4px;
		padding: 6px;
		font-family: Consolas, monospace;
		font-size: 11px;
		line-height: 1.45;
	}
	.log-line { margin-bottom: 3px; word-break: break-word; }
	.log-time { color: #66778c; margin-right: 5px; }
	.log-ok { color: #6fd39a; }
	.log-error { color: #f08a8a; }
	.log-info { color: #c3cedc; }
	.limits p { margin: 0 0 7px; font-size: 11px; color: #a8b6c8; line-height: 1.5; }
	.limits .credits { margin-bottom: 0; color: #74859a; }
	.limits a { color: #7fb2ee; }
</style>
