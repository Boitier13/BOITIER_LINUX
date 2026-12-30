// Serveur HTTP local sans dépendance : requis pour l'isolation multi-origines
// (COOP/COEP) nécessaire à SharedArrayBuffer / WebAssembly threads dans CheerpX.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build');
const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 4173);

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.wasm': 'application/wasm',
	'.ico': 'image/x-icon',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.txt': 'text/plain; charset=utf-8',
	'.list': 'text/plain; charset=utf-8'
};

function isolationHeaders() {
	return {
		'Cross-Origin-Opener-Policy': 'same-origin',
		'Cross-Origin-Embedder-Policy': 'require-corp',
		'Cross-Origin-Resource-Policy': 'cross-origin',
		'X-Content-Type-Options': 'nosniff'
	};
}

export function createServer() {
	return http.createServer(async (req, res) => {
		try {
			if (req.method !== 'GET' && req.method !== 'HEAD') {
				res.writeHead(405, isolationHeaders());
				res.end('Method Not Allowed');
				return;
			}
			const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
			const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
			const filePath = path.resolve(root, rel);
			if (!filePath.startsWith(root + path.sep) && filePath !== root) {
				res.writeHead(403, isolationHeaders());
				res.end('Forbidden');
				return;
			}
			let stat;
			try {
				stat = await fs.stat(filePath);
			} catch {
				res.writeHead(404, isolationHeaders());
				res.end('Not Found');
				return;
			}
			if (!stat.isFile()) {
				res.writeHead(404, isolationHeaders());
				res.end('Not Found');
				return;
			}
			const ext = path.extname(filePath).toLowerCase();
			const headers = {
				...isolationHeaders(),
				'Content-Type': MIME[ext] || 'application/octet-stream',
				'Content-Length': stat.size,
				'Cache-Control': ext === '.html' || filePath.endsWith('serviceWorker.js')
					? 'no-cache' : 'public, max-age=3600'
			};
			res.writeHead(200, headers);
			if (req.method === 'HEAD') res.end();
			else res.end(await fs.readFile(filePath));
		} catch (e) {
			res.writeHead(500, isolationHeaders());
			res.end('Internal Server Error');
		}
	});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	createServer().listen(port, host, () => {
		console.log(`Boitier Linux Test Lab : http://127.0.0.1:${port}/`);
		console.log('En-têtes COOP/COEP actifs (isolation multi-origines requise par CheerpX).');
	});
}
