// Contrôleur CheerpX / WebVM pour le laboratoire.
// Aucune simulation : le moteur WebAssembly exécute de vrais binaires x86 32 bits.

import { safeFileName } from './format.js';

export function checkIsolation() {
	if (!window.crossOriginIsolated) {
		throw new Error(
			"L'isolation multi-origines est absente (SharedArrayBuffer indisponible). " +
			"Le serveur doit envoyer Cross-Origin-Opener-Policy: same-origin et " +
			"Cross-Origin-Embedder-Policy: require-corp."
		);
	}
	if (!window.isSecureContext) {
		throw new Error('Contexte non sécurisé : utilisez http://127.0.0.1 ou https.');
	}
}

export function createVM({ profile, term, canvas, onEvent, onReady, onActivateConsole, loadCheerpX = () => import('@leaningtech/cheerpx') }) {
	let CheerpXModule = null;
	let cx = null;
	let activateFunc = null;
	let cxReadFunc = null;
	let blockCache = null;
	let dataDevice = null;
	let running = false;
	let stopping = false;
	let processCount = 0;
	let cpuEvents = [];
	let cpuTimer = 0;
	let cpuPercent = 0;
	let diskActive = false;
	let startedAt = 0;

	function emit(level, text) {
		if (onEvent) onEvent({ level, text, time: Date.now() });
	}

	function writeData(buf, vt) {
		// VT1 = console texte (xterm.js), VT7 = affichage graphique KMS
		if (vt != 1 || !term) return;
		term.write(new Uint8Array(buf));
	}

	function readData(str) {
		if (cxReadFunc == null) return;
		for (let i = 0; i < str.length; i++) {
			cxReadFunc(str.charCodeAt(i));
		}
	}

	function expireCpuEvents(now, limit) {
		while (cpuEvents.length > 1 && cpuEvents[1].t < limit) cpuEvents.shift();
	}

	function computeCpu(now, limit) {
		let active = 0;
		let lastActive = limit;
		let wasActive = false;
		for (const e of cpuEvents) {
			const t = Math.max(e.t, limit);
			if (e.state === 'ready') {
				active += t - lastActive;
				wasActive = false;
			} else {
				lastActive = t;
				wasActive = true;
			}
		}
		if (wasActive) active += now - lastActive;
		cpuPercent = Math.min(100, Math.ceil((active / 10000) * 100));
	}

	function cleanupCpu() {
		const now = Date.now();
		const limit = now - 10000;
		expireCpuEvents(now, limit);
		computeCpu(now, limit);
		if (cpuEvents.length === 0) {
			clearInterval(cpuTimer);
			cpuTimer = 0;
		}
	}

	function cpuCallback(state) {
		const now = Date.now();
		const limit = now - 10000;
		expireCpuEvents(now, limit);
		cpuEvents.push({ t: now, state });
		computeCpu(now, limit);
		if (!cpuTimer) cpuTimer = setInterval(cleanupCpu, 2000);
	}

	function diskCallback(state) {
		diskActive = state !== 'ready';
	}

	function handleActivateConsole(vt) {
		if (onActivateConsole) onActivateConsole(vt);
		// Selon la documentation CheerpX, la fonction renvoyée par setActivateConsole
		// doit être appelée pour terminer la commutation de terminal virtuel (VT7).
		if (activateFunc) activateFunc(vt);
	}

	function handleProcessCreated() {
		processCount++;
		if (processCount === 1) {
			emit('ok', 'Premier processus Linux exécuté : l’environnement est actif.');
			if (onReady) onReady();
		}
	}

	function setScreenSize(el) {
		if (!cx || !el) return;
		const w = el.offsetWidth;
		const h = el.offsetHeight;
		if (w === 0 || h === 0) return;
		// WebVM utilise une résolution interne minimale de 1024x768 pour
		// garantir une mise en page Xorg lisible, puis l'canvas est mis à l'échelle.
		const minW = 1024;
		const minH = 768;
		let mult = 1.0;
		if (w < minW) mult = minW / w;
		if (h < minH) mult = Math.max(mult, minH / h);
		cx.setKmsCanvas(el, Math.floor(w * mult), Math.floor(h * mult));
	}

	async function startBlockDevice() {
		const url = profile.diskImageUrl;
		try {
			return await CheerpXModule.CloudDevice.create(url);
		} catch (e) {
			// Repli identique à WebVM.svelte si WebSocket échoue : HTTPS en lecture seule.
			if (url.startsWith('wss:')) {
				emit('info', 'WebSocket indisponible, tentative en HTTPS…');
				return await CheerpXModule.CloudDevice.create('https:' + url.slice(4));
			}
			throw e;
		}
	}

	async function start() {
		if (running || stopping) return;
		startedAt = Date.now();
		running = true;
		try {
			checkIsolation();
			emit('info', 'Chargement du moteur WebAssembly (CheerpX)…');
			CheerpXModule = await loadCheerpX();
			if (stopping) return;

			emit('info', 'Ouverture de l’image disque WebVM (blocs à la demande)…');
			const blockDevice = await startBlockDevice();
			blockCache = await CheerpXModule.IDBDevice.create(profile.cacheId);
			const overlayDevice = await CheerpXModule.OverlayDevice.create(blockDevice, blockCache);
			const webDevice = await CheerpXModule.WebDevice.create('');
			dataDevice = await CheerpXModule.DataDevice.create();

			const mountPoints = [
				{ type: 'ext2', dev: overlayDevice, path: '/' },
				{ type: 'dir', dev: webDevice, path: '/web' },
				{ type: 'dir', dev: dataDevice, path: '/data' },
				{ type: 'devs', path: '/dev' },
				{ type: 'devpts', path: '/dev/pts' },
				{ type: 'proc', path: '/proc' },
				{ type: 'sys', path: '/sys' }
			];

			emit('info', 'Initialisation du noyau Linux…');
			// Pas d'interface réseau : aucun compte Tailscale / BrowserPod requis.
			cx = await CheerpXModule.Linux.create({ mounts: mountPoints });
			if (stopping) return;

			cx.registerCallback('cpuActivity', cpuCallback);
			cx.registerCallback('diskActivity', diskCallback);
			cx.registerCallback('processCreated', handleProcessCreated);
			cxReadFunc = cx.setCustomConsole(writeData, term.cols, term.rows);
			term.onData(readData);
			activateFunc = cx.setActivateConsole(handleActivateConsole);
			if (canvas) setScreenSize(canvas);

			emit('ok', 'Moteur Linux initialisé, système lancé.');
			if (profile.needsDisplay) {
				emit('info', 'Affichage KMS configuré (Xorg / i3). Le bureau apparaît dès que X11 active VT7.');
			}

			// cx.run() ne se résout qu'à la sortie du processus : ne pas l'attendre ici,
			// sinon l'interface resterait indéfiniment en « démarrage ».
			void (async () => {
				let relaunches = 0;
				while (!stopping) {
					try {
						const res = await cx.run(profile.cmd, profile.args, profile.opts);
						if (profile.cmd !== '/bin/bash') {
							if (!stopping) emit('error', `Le processus ${profile.cmd} s est terminé avec le code ${res.status}.`);
							break;
						}
						if (++relaunches > 3) {
							emit('error', 'Le shell s est arrêté plusieurs fois de suite.');
							break;
						}
						emit('info', 'Nouveau shell lancé…');
						await new Promise((r) => setTimeout(r, 500));
					} catch (e) {
						if (!stopping) emit('error', `Exécution interrompue : ${e && e.message ? e.message : String(e)}`);
						break;
					}
				}
			})();
		} catch (e) {
			emit('error', `Échec du démarrage : ${e && e.message ? e.message : String(e)}`);
			throw e;
		}
	}

	function stop() {
		stopping = true;
		running = false;
		if (cpuTimer) {
			clearInterval(cpuTimer);
			cpuTimer = 0;
		}
		cxReadFunc = null;
		activateFunc = null;
		try {
			if (cx && typeof cx.delete === 'function') cx.delete();
		} catch (e) {
			emit('info', `Nettoyage CheerpX : ${String(e)}`);
		}
		cx = null;
		CheerpXModule = null;
		dataDevice = null;
		blockCache = null;
		if (term) {
			try { term.dispose(); } catch (e) { /* déjà fermé */ }
		}
		if (canvas) {
			const ctx = canvas.getContext('2d');
			if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
		}
		emit('info', 'Environnement Linux arrêté.');
	}

	async function resetDisk() {
		if (blockCache) {
			await blockCache.reset();
			emit('ok', 'Cache disque (modifications enregistrées) effacé.');
		} else {
			const mod = CheerpXModule || (await loadCheerpX());
			const idb = await mod.IDBDevice.create(profile.cacheId);
			await idb.reset();
			emit('ok', 'Cache disque effacé.');
		}
	}

	async function importFile(file) {
		if (!cx || !dataDevice) throw new Error('Linux doit être démarré avant de transférer un fichier.');
		const name = safeFileName(file.name);
		const bytes = new Uint8Array(await file.arrayBuffer());
		await dataDevice.writeFile('/' + name, bytes);
		const uid = profile.opts.uid ?? 1000;
		const gid = profile.opts.gid ?? 1000;
		const dest = `${profile.homeDir}/${name}`;
		const res = await cx.run('/bin/cp', [`/data/${name}`, dest], { uid, gid });
		if (res.status !== 0) throw new Error(`cp a échoué (code ${res.status})`);
		await cx.run('/bin/chmod', ['666', dest], { uid: 0, gid: 0 });
		return { name, dest, size: bytes.length };
	}

	function sendCommand(cmd) {
		if (cxReadFunc == null) throw new Error('Le terminal Linux n est pas prêt.');
		readData(cmd + '\r');
	}

	async function storageEstimate() {
		try {
			const e = (await navigator.storage?.estimate?.()) || {};
			return { usage: e.usage ?? null, quota: e.quota ?? null };
		} catch (e) {
			return { usage: null, quota: null };
		}
	}

	function memoryInfo() {
		const m = performance.memory;
		if (!m) return null;
		return { used: m.usedJSHeapSize, total: m.totalJSHeapSize, limit: m.jsHeapSizeLimit };
	}

	return {
		start,
		stop,
		resetDisk,
		importFile,
		sendCommand,
		storageEstimate,
		memoryInfo,
		setScreenSize: () => setScreenSize(canvas),
		get running() { return running; },
		get processCount() { return processCount; },
		get cpuPercent() { return cpuPercent; },
		get diskActive() { return diskActive; },
		get uptimeMs() { return startedAt ? Date.now() - startedAt : 0; }
	};
}
