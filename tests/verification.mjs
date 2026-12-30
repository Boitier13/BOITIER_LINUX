import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from '../server.mjs';
import { PROFILES } from '../src/lib/lab/profiles.js';
import { safeFileName, formatBytes, fitColumns } from '../src/lib/lab/format.js';

const server = createServer();
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

test.after(() => server.close());

test('en-têtes d’isolation multi-origines présents sur la page', async () => {
	const res = await fetch(base + '/');
	assert.equal(res.status, 200);
	assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
	assert.equal(res.headers.get('cross-origin-embedder-policy'), 'require-corp');
	assert.equal(res.headers.get('cross-origin-resource-policy'), 'cross-origin');
	assert.match(res.headers.get('content-type'), /text\/html/);
	const html = await res.text();
	assert.match(html, /BOITIER LINUX TEST LAB/);
	assert.match(html, /<html lang="fr">/);
	// Aucune dépendance externe inutile (polices, télémétrie)
	assert.doesNotMatch(html, /fonts\.googleapis|plausible|anthropic/i);
});

test('fichiers statiques servis avec les bons types', async () => {
	for (const [p, expected] of [
		['/serviceWorker.js', /text\/javascript/],
		['/tower.ico', /image\/x-icon/]
	]) {
		const res = await fetch(base + p);
		assert.equal(res.status, 200, p);
		assert.match(res.headers.get('content-type'), expected, p);
		assert.equal(res.headers.get('cross-origin-embedder-policy'), 'require-corp');
	}
});

test('accès hors du répertoire build refusé', async () => {
	const res = await fetch(base + '/../package.json');
	assert.ok(res.status === 403 || res.status === 404);
});

test('profils WebVM conformes aux configurations officielles', () => {
	assert.equal(PROFILES.graphique.diskImageType, 'cloud');
	assert.equal(PROFILES.graphique.needsDisplay, true);
	assert.equal(PROFILES.graphique.cmd, '/sbin/init');
	assert.equal(PROFILES.terminal.needsDisplay, false);
	assert.equal(PROFILES.terminal.cmd, '/bin/bash');
	assert.notEqual(PROFILES.graphique.cacheId, PROFILES.terminal.cacheId);
	for (const p of Object.values(PROFILES)) {
		assert.match(p.diskImageUrl, /^wss:\/\/disks\.webvm\.io\/.+\.ext2$/);
	}
});

test('premier démarrage non bloqué et erreurs CheerpX journalisées', async () => {
	const src = await fs.readFile(new URL('../src/routes/+page.svelte', import.meta.url), 'utf8');
	const start = src.slice(src.indexOf('async function start()'), src.indexOf('function stop()'));
	assert.match(start, /if \(vm \|\| !termReady \|\| status === 'démarrage' \|\| status === 'actif'\) return;/);
	assert.doesNotMatch(start, /if \(!vm \|\|/);
	assert.match(start, /log\(level, text\)/);
	assert.match(start, /log\('error', `Démarrage interrompu/);
});

test('colonnes du terminal recadrées hors de la barre de défilement', () => {
	// 2 colonnes de 8 px masquées par la barre de défilement (cas observé dans Edge)
	assert.equal(fitColumns({ screenWidth: 1080, viewportWidth: 1064, cols: 135 }), 133);
	// Aucun débordement : dimensions inchangées
	assert.equal(fitColumns({ screenWidth: 1000, viewportWidth: 1000, cols: 125 }), 125);
	// Garde-fou : jamais moins de 20 colonnes
	assert.equal(fitColumns({ screenWidth: 5000, viewportWidth: 100, cols: 60 }), 20);
	assert.equal(fitColumns({ screenWidth: 0, viewportWidth: 0, cols: 80 }), 80);
});

test('nom de fichier sûr pour l’import et formatage', () => {
	assert.equal(safeFileName('C:\\dossier\\mon app.deb'), 'mon_app.deb');
	assert.equal(safeFileName('../../etc/passwd'), 'passwd');
	assert.equal(safeFileName('...'), 'fichier');
	assert.equal(formatBytes(1536), '1.5 Ko');
	assert.equal(formatBytes(null), '—');
});
