// Test de câblage du contrôleur avec un moteur CheerpX simulé.
// Il vérifie l'appel correct de l'API CheerpX, PAS le fonctionnement du moteur réel :
// celui-ci doit être validé dans Microsoft Edge sur le Dell OptiPlex 780.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVM, checkIsolation } from '../src/lib/lab/vm.js';
import { PROFILES } from '../src/lib/lab/profiles.js';

function makeFakeCheerpX(state) {
	const Linux = {
		async create(opts) {
			state.createOpts = opts;
			state.linux = {
				callbacks: {},
				registerCallback(name, cb) { this.callbacks[name] = cb; },
				setCustomConsole(write, cols, rows) {
					state.console = { write, cols, rows };
					return (code) => state.input.push(code);
				},
				setActivateConsole(cb) { state.activate = cb; },
				setKmsCanvas(canvas, w, h) { state.kms = { canvas, w, h }; },
				run(cmd, args, opts) {
					state.runs.push({ cmd, args, opts });
					if (cmd !== '/sbin/init') return Promise.resolve({ status: 0 });
					return new Promise((resolve) => { state.resolveInit = () => resolve({ status: 0 }); });
				},
				delete() { state.deleted = true; if (state.resolveInit) state.resolveInit(); }
			};
			return state.linux;
		}
	};
	return {
		Linux,
		CloudDevice: { create: async (url) => { state.deviceUrl = url; return { url }; } },
		IDBDevice: { create: async (name) => ({ name, writeFile: async (p, d) => state.dataFiles.set(p, d), reset: async () => { state.reset = true; } }) },
		OverlayDevice: { create: async (src, idb) => ({ src, idb }) },
		WebDevice: { create: async (url) => ({ url }) },
		DataDevice: { create: async () => ({ writeFile: async (p, d) => state.dataFiles.set(p, d) }) }
	};
}

test('checkIsolation exige un contexte isolé', () => {
	globalThis.window = { crossOriginIsolated: false, isSecureContext: true };
	assert.throws(() => checkIsolation(), /isolation multi-origines/);
	globalThis.window = { crossOriginIsolated: true, isSecureContext: true };
	assert.doesNotThrow(() => checkIsolation());
});

test('câblage complet : montages, console, KMS, commandes, import, arrêt', async () => {
	globalThis.window = { crossOriginIsolated: true, isSecureContext: true };
	Object.defineProperty(globalThis, 'navigator', {
		value: { storage: { estimate: async () => ({ usage: 0, quota: 100 }) } },
		configurable: true
	});

	const state = {
		createOpts: null, console: null, activate: null, kms: null,
		runs: [], input: [], dataFiles: new Map(), deleted: false, resolveInit: null
	};
	const events = [];
	const handlers = {};
	const term = {
		cols: 80, rows: 24,
		write: (buf) => state.terminalOutput.push(...buf),
		onData: (fn) => { handlers.onData = fn; },
		dispose: () => { state.terminalDisposed = true; }
	};
	state.terminalOutput = [];
	const canvas = { offsetWidth: 900, offsetHeight: 600, getContext: () => ({ clearRect: () => {} }) };

	const vm = createVM({
		profile: PROFILES.graphique,
		term, canvas,
		onEvent: (e) => events.push(e),
		loadCheerpX: async () => makeFakeCheerpX(state)
	});

	const started = vm.start();
	// Attend que la boucle de démarrage atteigne cx.run('/sbin/init')
	for (let i = 0; i < 50 && state.runs.length === 0; i++) {
		await new Promise((r) => setTimeout(r, 10));
	}
	assert.equal(state.deviceUrl, PROFILES.graphique.diskImageUrl);
	assert.deepEqual(state.createOpts.mounts.map((m) => m.path),
		['/', '/web', '/data', '/dev', '/dev/pts', '/proc', '/sys']);
	assert.equal(state.createOpts.mounts[0].type, 'ext2');
	// Mise à l'échelle proportionnelle pour couvrir au moins 1024x768 (identique à WebVM)
	assert.equal(state.kms.w, 1152);
	assert.equal(state.kms.h, 768);
	// Le premier processus réel confirme le démarrage
	assert.ok(!events.some((e) => e.level === 'ok'));
	state.linux.callbacks.processCreated();
	assert.ok(events.some((e) => e.level === 'ok' && /processus Linux exécuté/i.test(e.text)));

	// VT1 -> terminal, VT7 ignoré par la console texte
	state.console.write(new TextEncoder().encode('A'), 1);
	state.console.write(new TextEncoder().encode('B'), 7);
	assert.deepEqual(state.terminalOutput, [65]);

	// Frappe clavier -> codes de caractères vers CheerpX
	handlers.onData('ls\r');
	assert.deepEqual(state.input, [108, 115, 13]);

	// Commande rapide envoyée au shell
	vm.sendCommand('uname -a');
	assert.equal(state.input.at(-1), 13);

	// Import réel via DataDevice + /bin/cp + chmod
	const file = { name: '../test app.deb', arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
	const imported = await vm.importFile(file);
	assert.equal(imported.name, 'test_app.deb');
	assert.equal(imported.dest, '/home/user/test_app.deb');
	assert.equal(state.dataFiles.get('/test_app.deb').length, 3);
	assert.equal(state.runs.at(-2).cmd, '/bin/cp');
	assert.equal(state.runs.at(-1).cmd, '/bin/chmod');

	// Callback CPU réel transmis
	state.createOpts && vm.stop();
	assert.equal(state.deleted, true);
	assert.equal(state.terminalDisposed, true);
	await started;
});
