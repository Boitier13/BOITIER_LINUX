# Boitier Linux Test Lab — Prototype 1

Laboratoire local de test d'applications Linux dans Microsoft Edge (Windows 10), construit **autour du moteur officiel WebVM / CheerpX**, sans simulation ni faux environnement Linux.

**Objectif de cette première livraison :** prouver que le moteur démarre réellement dans Edge sur un Dell OptiPlex 780, ouvrir un terminal Linux et lancer au moins une véritable application graphique Linux, avec une consommation maîtrisée et un arrêt complet.

---

## 1. Étude du dépôt officiel WebVM

Dépôt de référence : [leaningtech/webvm](https://github.com/leaningtech/webvm) (ce dépôt en est une personnalisation ; **tous les fichiers amont sont conservés**, dont `src/lib/` et la page de démonstration `/alpine.html`, à titre de référence. Le laboratoire charge uniquement ses propres modules : ~370 Ko de JS/CSS au démarrage, sans charger les ressources de la page amont).

### Architecture

| Composant | Rôle |
|---|---|
| **CheerpX** (`@leaningtech/cheerpx`, version 1.5.4) | Compilateur JIT x86 → WebAssembly, système de fichiers en blocs, émulation d'appels système Linux |
| **Image disque `.ext2`** | Système Linux complet 32 bits, diffusé en blocs à la demande (`wss://disks.webvm.io/...`) |
| **OverlayDevice + IDBDevice** | Les modifications sont enregistrées uniquement dans IndexedDB (couche différentielle), pas de téléchargement du `.ext2` entier |
| **xterm.js** | Console VT1 interactive (`setCustomConsole`) |
| **setKmsCanvas** | Affichage graphique réel (VT7) sur un `<canvas>` pour Xorg |
| **COOP / COEP** | Isolation multi-origines obligatoire pour `SharedArrayBuffer` / WebAssembly |

WebVM ne nécessite aucun serveur d'application : tout s'exécute côté client. Le moteur WebAssembly est chargé à la demande depuis `https://cxrtnc.leaningtech.com/1.5.4/cx.esm.js`.

### Possibilités

- Exécution de vrais binaires Linux sans installation sur Windows, sans modification du système, sans droits administrateur.
- Console interactive complète, processus réels, système de fichiers persistant (modifications en cache IndexedDB).
- Affichage graphique X11 via le pilote KMS de CheerpX (image officielle Alpine / Xorg / i3).
- Transfert de fichiers du navigateur vers `/data` puis `/home/user` via `DataDevice` + `/bin/cp`.

### Limites importantes

- **Binaires x86 32 bits (i386) uniquement** : les exécutables x86_64 ne sont pas pris en charge par CheerpX 1.5.4.
- **Pas d'accélération 3D**.
- **Pas de sockets TCP/UDP natifs** : sans interface réseau configurée, la VM fonctionne hors ligne (les serveurs sur `127.0.0.1` dans la VM restent accessibles depuis la VM). Le réseau externe de WebVM passe par BrowserPod (connexion GitHub) ou Tailscale ; **aucun des deux n'est activé ici**, conformément à l'exigence « aucun service cloud payant / aucun compte requis ».
- `ping` (ICMP) non disponible dans WebVM ; utiliser `curl`/`wget` si un réseau est ajouté plus tard.
- Mémoire WebAssembly non exposée par Edge : seul le tas JavaScript (`performance.memory`) et l'usage IndexedDB (`navigator.storage.estimate()`) sont mesurables côté navigateur.
- Le premier démarrage sur disque mécanique peut être long (JIT + décompression des blocs du système).

### Conditions de licence

- **Code WebVM : Apache License 2.0** (`LICENSE.txt`) — modification et redistribution autorisées avec conservation des avis.
- **Moteur CheerpX : licence propriétaire « Community License »** (`node_modules/@leaningtech/cheerpx/LICENSE.txt`, [cheerpx.io/docs/licensing](https://cheerpx.io/docs/licensing)) :
  - gratuite pour les **particuliers** (projets personnels, y compris publics ou monétisables), les projets **FOSS** et les **évaluations techniques** ;
  - **interdit d'héberger le runtime CheerpX soi-même** sans licence commerciale : le prototype utilise donc uniquement le runtime officiel `cxrtnc.leaningtech.com` ;
  - crédit obligatoire : WebVM / CheerpX (Leaning Technologies).
- Ce laboratoire est destiné à un usage personnel de test sur le poste de l'utilisateur.

---

## 2. Contraintes matérielles (Dell OptiPlex 780)

| Composant | Conséquence de conception |
|---|---|
| Core 2 Duo E8400 3 GHz (2 cœurs) | Un seul environnement Linux à la fois ; pas de bureau lourd (i3 uniquement, pas de GNOME/KDE) |
| 6 Go RAM | Démarrage manuel, arrêt qui recharge la page pour libérer toute la mémoire WebAssembly |
| Disque dur mécanique | Image diffusée par blocs à la demande + cache différentiel IndexedDB ; bouton « Effacer le cache disque » ; aucun téléchargement complet d'image |
| Intel Q45/Q43 (GMA X4500) | Rendu `<canvas>` 2D uniquement, pas de WebGL ni de 3D |
| Écran 1440 × 900 | Interface une colonne + panneau latéral de 320 px, sans animations |
| Windows 10 Pro 22H2 / Edge | Serveur local Node.js sans dépendance `server.mjs` avec en-têtes COOP/COEP |

---

## 3. Ce que fait réellement le prototype 1

- Tableau de bord français sobre (police système Segoe UI, aucune police ni télémétrie externe).
- **Démarrer Linux** : charge CheerpX, monte l'image WebVM demandée et lance `/sbin/init` (profil graphique) ou `/bin/bash` (profil terminal).
- **Arrêter** : `cx.delete()`, fermeture du terminal, puis rechargement de la page pour garantir la libération de la mémoire WebAssembly.
- **Deux profils** (un seul actif à la fois) :
  - `Alpine graphique (Xorg + i3)` — `wss://disks.webvm.io/alpine_20251007.ext2`, `/sbin/init` : fenêtres X11 réelles + terminal ;
  - `Debian terminal (plus léger)` — `wss://disks.webvm.io/debian_bookworm_10122026.ext2`, `/bin/bash --login` : repli si le Core 2 Duo peine avec Xorg.
- **Terminal Linux** interactif (xterm.js ↔ VT1) et **fenêtre graphique** (canvas ↔ VT7), bascule par onglets ou par l'activation VT7 du noyau, avec recalcul de la largeur du terminal lorsqu'il devient visible pour éviter que la barre de défilement ne masque les derniers caractères.
- **Commandes de test réelles** envoyées au shell : `uname -a`, `ls -la /home/user`, `xterm &`, `pcmanfm &` (détection automatique de `DISPLAY`).
- **Import de fichiers** réel (sélection ou glisser-déposer) vers `/home/user` dans la VM.
- **Journal d'erreurs et de résultats** : phases de démarrage, erreurs moteur, résultats de transfert.
- **Indicateurs** : état, durée, nombre de processus créés par CheerpX, activité CPU de la VM, mémoire JS (indicative), taille du cache IndexedDB, avec bouton d'effacement du cache.

### Non implémenté volontairement à ce stade (étapes 3 et 4)

- Installation automatique `.deb` / AppImage / ZIP / projets sources : le transfert fonctionne, l'installation n'est pas simulée.
- Gestion de projets, rapports de test, réseau externe.
- Aucun compte GitHub, Tailscale ou BrowserPod n'est requis.

---

## 4. Lancement sur le Dell OptiPlex 780 (Windows 10 + Edge)

1. Installer **Node.js LTS** depuis [nodejs.org](https://nodejs.org/) (sans compte, sans carte bancaire), **une seule fois si ce n'est pas déjà fait**.
2. Ouvrir le dossier du projet, puis double-cliquer sur **`demarrer.bat`**. Aucune autre commande à taper :
   - **Vérification automatique** de la présence de `node`, de `npm` et d'une version ≥ 18.13 ; affichage de la version détectée, ou message clair avec le lien d'installation si absent (le script **ne modifie jamais Windows**).
   - Installation des dépendances (`npm ci`) et compilation (`npm run build`) uniquement si nécessaire.
   - Lancement de `node server.mjs` sur `http://127.0.0.1:4173/` et ouverture automatique de Microsoft Edge (chemins standard `Program Files (x86)` et `Program Files`, avec repli sur le navigateur par défaut).
   - Laisser la fenêtre noire ouverte pendant les tests ; la fermer pour couper le serveur.
3. Alternativement, en ligne de commande :
   ```
   npm ci
   npm run build
   node server.mjs
   ```
   puis ouvrir `http://127.0.0.1:4173/` dans Edge.

> `server.mjs` envoie `Cross-Origin-Opener-Policy: same-origin` et `Cross-Origin-Embedder-Policy: require-corp`. Ces en-têtes sont **indispensables** : sans eux, `SharedArrayBuffer` est absent et CheerpX refuse de démarrer. `serviceWorker.js` sert de filet de sécurité pour un hébergement statique sans ces en-têtes.

---

## 5. Protocole de vérification sur le poste cible

À exécuter **sur le Dell OptiPlex 780**, dans Edge, et à relever pour décider de la suite :

1. **Isolation** : `F12` → Console → taper `window.crossOriginIsolated` → doit renvoyer `true`.
2. **Démarrage** : cliquer « Démarrer Linux ». Le journal affiche « Chargement du moteur… », « Ouverture de l'image disque… », « Initialisation du noyau Linux… », puis « Moteur Linux initialisé, système lancé » et « Premier processus Linux exécuté ». Le badge passe alors à **actif** (sans attendre la fin de `/sbin/init`, qui tourne en continu). Les avertissements OpenRC `Function not implemented` (montage `/proc`, `/run`, `/dev/kms`, `/tmp`) sont normaux dans CheerpX et non bloquants. Mesurer le temps jusqu'au prompt `login:`.
3. **Terminal** : identifiants de l'image Alpine officielle : **`user` / `password`** (ou **`root` / `password`**). Après connexion, taper `uname -a` puis `id`.
4. **Application graphique réelle** : le gestionnaire d'affichage LightDM (autologin `user`, session `i3`) active VT7 dès que Xorg est prêt ; l'interface bascule alors automatiquement sur l'onglet « Fenêtre graphique ». Si le prompt `login:` reste affiché, se connecter en `user` puis lancer `startx` (ou utiliser l'onglet « Fenêtre graphique » une fois X11 actif). Ensuite, cliquer sur **« xterm (fenêtre X11) »** ou **« pcmanfm (fichiers) »** : une véritable fenêtre X11 doit apparaître ; tester clic, menu et saisie.
5. **Ressources** : relever « Mémoire JS (Edge) », « Cache disque (Edge) » et le gestionnaire des tâches Windows (processus `msedge.exe`).
6. **Arrêt** : cliquer « Arrêter ». La page se recharge en état « arrêté », le journal confirme la libération de la mémoire ; vérifier dans le gestionnaire des tâches Windows que la consommation retombe.
7. **Repli** : si le profil graphique est trop lent, sélectionner « Debian terminal (plus léger) » après l'arrêt et refaire les étapes 2, 3, 5 et 6.

**Résultat à communiquer pour la suite :** temps de démarrage, application graphique lancée (ou message d'erreur exact), mémoire Edge mesurée, comportement de l'arrêt.

---

## 6. Compatibilité avec Zorin OS Core 18.2 (Ubuntu 24.04)

Ce laboratoire est un **indicateur précoce**, pas une certification :

- Zorin OS Core 18.2 est 64 bits ; CheerpX n'exécute que des binaires **i386 32 bits**. La majorité des `.deb` et AppImage modernes ne pourront pas être lancés tels quels.
- L'image de test est Alpine 3.17 (musl, i3) ou Debian Bookworm i386, **pas** Ubuntu 24.04 / GNOME. Les bibliothèques, `glibc`, `systemd`, les pilotes et le bureau diffèrent.
- Pas d'accélération 3D, pas de périphériques réels, pas de gestion d'énergie ni d'impression.
- **Un succès dans WebVM ne garantit pas un fonctionnement sur Zorin OS. Un échec ici ne prouve pas que l'application est cassée sur Zorin OS.**

---

## 7. Vérifications automatisées exécutées ici

```
npm run build     # compilation SvelteKit (interface statique ~506 Ko)
npm test          # 7 tests : en-têtes COOP/COEP, MIME, profils, import sûr,
                  # câblage de l'API CheerpX avec moteur simulé
```

Ces tests vérifient l'interface, le serveur local et le câblage de l'API ; **ils ne remplacent pas le test réel du moteur WebAssembly dans Edge sur le Dell OptiPlex 780**, impossible à exécuter dans l'environnement de développement (aucun navigateur ni accès à `cxrtnc.leaningtech.com` depuis ce bac à sable).

---

## 8. Crédits

Basé sur [WebVM](https://github.com/leaningtech/webvm) (Apache 2.0) et [CheerpX](https://cheerpx.io/) (Community License) par Leaning Technologies ; xterm.js (MIT).
