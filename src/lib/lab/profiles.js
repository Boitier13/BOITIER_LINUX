// Profils basés sur les configurations officielles de WebVM :
// - config_public_alpine.js (Xorg + i3, affichage KMS)
// - config_public_terminal.js (Debian Bookworm, terminal)
// Les images sont diffusées en blocs à la demande par le service WebVM :
// aucun fichier .ext2 complet n'est téléchargé sur le disque dur.

export const PROFILES = {
	graphique: {
		id: 'graphique',
		label: 'Alpine graphique (Xorg + i3)',
		short: 'Graphique',
		description: 'Image officielle WebVM Alpine : véritables fenêtres X11 + terminal.',
		diskImageUrl: 'wss://disks.webvm.io/alpine_20251007.ext2',
		diskImageType: 'cloud',
		needsDisplay: true,
		cmd: '/sbin/init',
		args: [],
		opts: { uid: 0, gid: 0 },
		cacheId: 'boitier_lab_alpine_blocks',
		homeDir: '/home/user'
	},
	terminal: {
		id: 'terminal',
		label: 'Debian terminal (plus léger)',
		short: 'Terminal',
		description: 'Image officielle WebVM Debian Bookworm : terminal seul, sans serveur graphique.',
		diskImageUrl: 'wss://disks.webvm.io/debian_bookworm_10122026.ext2',
		diskImageType: 'cloud',
		needsDisplay: false,
		cmd: '/bin/bash',
		args: ['--login'],
		opts: {
			env: [
				'HOME=/home/user',
				'TERM=xterm',
				'USER=user',
				'SHELL=/bin/bash',
				'EDITOR=vim',
				'LANG=en_US.UTF-8',
				'LC_ALL=C'
			],
			cwd: '/home/user',
			uid: 1000,
			gid: 1000
		},
		cacheId: 'boitier_lab_debian_blocks',
		homeDir: '/home/user'
	}
};

export const DEFAULT_PROFILE = 'graphique';
