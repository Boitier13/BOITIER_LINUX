export function formatBytes(n) {
	if (n === null || n === undefined || !Number.isFinite(n)) return '—';
	const units = ['o', 'Ko', 'Mo', 'Go'];
	let v = n;
	let i = 0;
	while (v >= 1024 && i < units.length - 1) {
		v /= 1024;
		i++;
	}
	return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatDuration(ms) {
	if (!Number.isFinite(ms) || ms < 0) return '—';
	const total = Math.floor(ms / 1000);
	const m = Math.floor(total / 60);
	const s = total % 60;
	return m > 0 ? `${m} min ${String(s).padStart(2, '0')} s` : `${s} s`;
}

export function safeFileName(name) {
	const base = String(name || '').split(/[\\/]/).pop();
	const clean = base.replace(/[^\w.\-+]/g, '_');
	if (clean === '' || /^\.+$/.test(clean)) return 'fichier';
	return clean;
}

// FitAddon ne déduit pas toujours la largeur de la barre de défilement (mesure faite
// avant son apparition) : les derniers caractères passaient sous la barre.
// Calcule le nombre de colonnes réellement visibles à partir de la largeur rendue.
export function fitColumns({ screenWidth, viewportWidth, cols, minCols = 20 }) {
	if (!cols || !screenWidth || !viewportWidth) return cols;
	const overflow = screenWidth - viewportWidth;
	if (overflow <= 0) return cols;
	const cellWidth = screenWidth / cols;
	if (!cellWidth) return cols;
	return Math.max(minCols, cols - Math.ceil(overflow / cellWidth));
}
