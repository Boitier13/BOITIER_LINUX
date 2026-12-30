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
