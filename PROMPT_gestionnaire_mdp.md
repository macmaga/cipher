# PROMPT POUR CLAUDE CODE — Gestionnaire de mots de passe style macOS

> Mode d'emploi : crée un dossier vide pour le projet, mets ce fichier dedans, lance `claude` dans ce dossier, passe en **mode plan** (Shift+Tab) et écris :
> « Lis PROMPT_gestionnaire_mdp.md en entier, pose-moi tes questions s'il en manque, puis propose un plan par phases avant d'écrire du code. »

---

## 0. Ton rôle et ta façon de travailler

Tu es un ingénieur senior spécialisé en applications desktop et en cryptographie appliquée. Tu construis avec moi, de A à Z, une application de bureau **gestionnaire de mots de passe**, hors ligne, chiffrée localement, au design inspiré des applications Apple sur macOS, que je distribuerai à d'autres personnes via GitHub.

Règles de travail :
1. **Planifie d'abord.** Avant tout code, propose l'architecture, l'arborescence et un plan par phases (section 9). Attends ma validation.
2. **Crée un `CLAUDE.md`** à la racine dès la phase 1 : résumé du projet, stack, commandes (dev, build, test, lint), règles de sécurité non négociables (section 4), conventions de code. Mets-le à jour quand quelque chose change.
3. **Travaille par phases** et arrête-toi à la fin de chacune : dis-moi ce qui est fait, comment le tester, et attends mon « ok » avant la suivante.
4. **Teste au fur et à mesure** (tests unitaires Rust pour toute la crypto, tests front). Une phase n'est finie que si `cargo test`, les tests front et le lint passent.
5. **Commits git propres** à chaque étape logique, messages en français ou en anglais, format conventionnel (`feat:`, `fix:`, `chore:`…).
6. **N'invente jamais de crypto maison.** Uniquement des bibliothèques reconnues et maintenues, avec leurs paramètres recommandés.
7. Si une instruction de ce prompt est techniquement mauvaise ou dangereuse, **dis-le** et propose mieux plutôt que de l'appliquer bêtement.
8. Code, commentaires et noms de variables en anglais ; **interface utilisateur et README en français** (prévois l'i18n pour ajouter l'anglais plus tard).

---

## 1. Le produit en une phrase

Une app de bureau légère (Windows en priorité, macOS et Linux aussi) qui stocke mes identifiants dans un **coffre chiffré local** protégé par un **mot de passe maître**, avec une interface qui ressemble à une vraie app macOS : fenêtre sans bordure système, coins arrondis, **les trois boutons ronds rouge/jaune/vert en haut à gauche**, et les **animations de fermeture/réduction façon Mac**.

Important : je partage **l'application**, pas mes mots de passe. Chaque personne qui l'installe crée son propre coffre sur son propre ordinateur.

---

## 2. Stack technique imposée (et pourquoi)

**Tauri 2 + Rust (backend) + React + TypeScript + Vite (interface).**

Raisons :
- Le look macOS (fenêtre sans bordure, flou, animations fluides) est bien plus simple et plus beau en HTML/CSS qu'en Python (Tkinter/PySide).
- La crypto se fait en **Rust**, côté natif : la clé du coffre ne passe jamais dans le JavaScript.
- Exécutables petits (quelques Mo) et faciles à publier sur GitHub Releases pour Windows (.msi/.exe), macOS (.dmg) et Linux (.AppImage/.deb).
- Les .exe Python packagés (PyInstaller) sont souvent signalés à tort par les antivirus, ce qui est rédhibitoire pour une app qu'on partage.

Détails :
- Gestionnaire de paquets : **pnpm**.
- Style : **CSS Modules ou Tailwind** (choisis et justifie), avec variables CSS pour les thèmes clair/sombre.
- Animations : **Framer Motion** (ou CSS pur si tu préfères, justifie).
- Icônes : **Lucide** (les SF Symbols d'Apple n'ont pas le droit d'être utilisés hors plateformes Apple).
- État : Zustand ou équivalent simple.
- Qualité : ESLint + Prettier (front), `cargo fmt` + `cargo clippy -D warnings` (Rust).
- Tests : `cargo test` (Rust), **Vitest** + Testing Library (front).

Crates Rust attendues (vérifie les versions actuelles) :
- `argon2` (dérivation de clé), `chacha20poly1305` (chiffrement XChaCha20-Poly1305), `rand` / `getrandom` (aléatoire système), `zeroize` + `secrecy` (effacement mémoire des secrets), `serde` / `serde_json`, `thiserror`, `uuid`.
- Plugins Tauri : `tauri-plugin-clipboard-manager`, `tauri-plugin-updater` (phase finale), `tauri-plugin-window-state` (mémoriser taille/position).
- Pour le flou sous Windows/macOS : crate `window-vibrancy` (Mica/Acrylic sous Windows 11, NSVisualEffectView sous macOS). Prévois un repli propre (fond opaque légèrement translucide) si l'effet n'est pas disponible (Windows 10, Linux).

---

## 3. Fonctionnalités

### 3.1 Version 1 (obligatoire)
**Premier lancement / onboarding**
- Écran de bienvenue → création du mot de passe maître (saisie + confirmation), jauge de robustesse (**zxcvbn**), refus si trop faible (score < 3), avertissement clair : *« Si vous oubliez ce mot de passe, vos données sont perdues. Personne ne peut le récupérer. »* avec case à cocher « J'ai compris ».

**Déverrouillage**
- Écran de verrouillage centré : icône de l'app, champ mot de passe, bouton « Déverrouiller », touche Entrée.
- Après plusieurs échecs : délai croissant entre tentatives (1 s, 2 s, 4 s… plafonné), sans jamais effacer le coffre.

**Entrées du coffre** — types :
- *Identifiant* : titre, site web (URL), nom d'utilisateur/e-mail, mot de passe, notes, favori, dossier/étiquette, dates de création/modification.
- *Note sécurisée* : titre + texte.
- (Prévoir le modèle de données pour ajouter *Carte bancaire* et *TOTP* plus tard.)

**Actions**
- Créer / modifier / dupliquer / supprimer (→ Corbeille, vidage manuel avec confirmation).
- Recherche instantanée (titre, site, utilisateur, notes) avec `Ctrl/Cmd+F`.
- Tri (nom, date de modification), favoris, étiquettes.
- Afficher/masquer le mot de passe (icône œil), **copier** utilisateur ou mot de passe en un clic.
- **Presse-papiers effacé automatiquement après 30 s** (réglable), seulement si son contenu est toujours celui qu'on a copié.
- Ouvrir le site dans le navigateur par défaut.
- Historique des 5 derniers mots de passe d'une entrée.

**Générateur de mots de passe**
- Mode aléatoire : longueur 8–128 (défaut 20), majuscules, minuscules, chiffres, symboles, exclure les caractères ambigus (0/O, l/1/I).
- Mode phrase de passe : 4–10 mots (défaut 5) depuis la liste **EFF large wordlist** (licence CC BY 3.0 — créditer dans le README), séparateur au choix, majuscule optionnelle, chiffre optionnel.
- Aléatoire généré **côté Rust** avec le générateur du système (OsRng), sans biais de modulo.
- Affichage de l'entropie estimée en bits.

**Sécurité au quotidien**
- **Verrouillage automatique** après X minutes d'inactivité (défaut 5, réglable), à la mise en veille si détectable, et option « verrouiller à la réduction ».
- Raccourci `Ctrl/Cmd+L` pour verrouiller tout de suite.
- **Changement du mot de passe maître** (sans re-chiffrer toutes les entrées grâce à la clé enveloppée, voir 4.2).

**Import / export**
- Export chiffré (fichier de sauvegarde au même format que le coffre).
- Import CSV depuis Chrome/Firefox/Bitwarden (colonnes mappées), avec avertissement sur la suppression du CSV en clair après import.
- Export CSV en clair **seulement** derrière une double confirmation + ressaisie du mot de passe maître.

**Réglages** (fenêtre ou panneau façon « Réglages » macOS)
- Délai de verrouillage, délai d'effacement du presse-papiers, thème (Système / Clair / Sombre), emplacement du coffre (afficher le chemin + bouton « Ouvrir le dossier »), à propos (version, licence, lien GitHub).

### 3.2 Version 2 (à prévoir dans l'architecture, ne pas coder maintenant)
Codes TOTP (2FA), cartes bancaires, Windows Hello / Touch ID pour déverrouiller, vérification des fuites via l'API Have I Been Pwned en k-anonymat (**désactivée par défaut**, c'est la seule fonction qui toucherait au réseau), audit (mots de passe réutilisés/faibles/anciens), extension navigateur.

---

## 4. Sécurité — règles NON NÉGOCIABLES

### 4.1 Principes
- **Zéro réseau** en V1 (hors vérification de mise à jour, désactivable). Pas de télémétrie, pas d'analytics, pas de polices ou scripts chargés depuis Internet : tout est embarqué.
- Le mot de passe maître et la clé de chiffrement **ne quittent jamais le processus Rust** et ne sont jamais écrits sur disque, ni dans les logs, ni dans les messages d'erreur.
- Le front ne reçoit que ce qui est affiché. Le mot de passe d'une entrée est demandé à Rust **uniquement** quand on clique sur « afficher » ou « copier ».
- Tous les secrets en mémoire Rust sont dans des types `Secret`/`Zeroizing` et effacés au verrouillage.
- **Tauri en mode le plus restrictif** : capabilities minimales (seulement les commandes nécessaires), CSP stricte (`default-src 'self'`), pas d'accès générique au système de fichiers depuis le JS, pas de `shell:open` arbitraire (n'ouvrir que des URL http/https validées).
- Désactiver le clic droit « Inspecter » et les devtools en build release.

### 4.2 Schéma cryptographique
- **Dérivation** : Argon2id, sel aléatoire de 16 octets, paramètres par défaut **m = 64 Mio, t = 3, p = 4** (stockés dans l'en-tête pour pouvoir les augmenter plus tard). Vise ~0,5–1 s de calcul sur un PC moyen ; mesure et ajuste.
- **Clé enveloppée** : au premier lancement, générer une **clé de coffre aléatoire de 32 octets** (DEK). La clé dérivée du mot de passe (KEK) sert uniquement à chiffrer cette DEK. Changer le mot de passe maître = re-chiffrer seulement la DEK.
- **Chiffrement** : XChaCha20-Poly1305 (AEAD), **nonce aléatoire de 24 octets neuf à chaque sauvegarde**. L'en-tête du fichier (magic, version, paramètres KDF, sel) est passé en **données associées (AAD)** pour qu'aucune modification ne passe inaperçue.
- **Format du fichier** (`vault.<extension>`), versionné :
  ```
  magic "PWMV" | version u16 | kdf params | salt | nonce_dek | DEK chiffrée+tag | nonce_data | données chiffrées+tag
  ```
  Données = JSON sérialisé de toutes les entrées (simple et suffisant pour quelques milliers d'entrées).
- **Mauvais mot de passe ou fichier altéré** → même erreur générique « Mot de passe incorrect ou coffre endommagé ». Jamais de crash.
- **Écriture atomique** : écrire dans un fichier temporaire, `fsync`, puis renommer. Garder une **sauvegarde automatique** des 3 dernières versions (`vault.bak1..3`).
- Emplacement : dossier de données de l'app propre à chaque OS (`%APPDATA%\<NomApp>\` sous Windows, `~/Library/Application Support/<NomApp>/` sous macOS, `~/.local/share/<NomApp>/` sous Linux).

### 4.3 Tests de sécurité obligatoires (Rust)
- Chiffrer → déchiffrer = identique.
- Mauvais mot de passe → erreur, pas de panique.
- Un seul octet modifié n'importe où dans le fichier → erreur.
- Deux sauvegardes successives → nonces différents.
- Changement de mot de passe maître → ancien refusé, nouveau accepté, données intactes.
- Générateur : longueurs, jeux de caractères respectés, aucun caractère exclu, distribution grossièrement uniforme sur un gros échantillon.
- Fichier tronqué / vide / version inconnue → erreur propre.

---

## 5. Design — style application Apple sur macOS

> Inspiration : l'app **Mots de passe** et **Réglages** de macOS (Sonoma/Sequoia). On s'inspire de l'esthétique, **on ne copie ni le nom, ni le logo, ni les ressources d'Apple**. L'app a son propre nom et sa propre icône.

### 5.1 La fenêtre
- `decorations: false` dans `tauri.conf.json` → on dessine notre propre barre de titre.
- **Sous macOS** : utiliser les **vrais boutons natifs** (`titleBarStyle: "Overlay"`, `hiddenTitle: true`, position des feux réglée pour être alignés avec la barre d'outils) — c'est ce qui donne le meilleur rendu là-bas.
- **Sous Windows et Linux** : boutons dessinés en HTML/CSS (section 5.2).
- Coins arrondis **10 px**, ombre portée douce et diffuse, fine bordure intérieure `1px rgba(255,255,255,0.08)` en mode sombre / `rgba(0,0,0,0.08)` en mode clair.
- Barre de titre de **52 px** de haut, entièrement déplaçable (`data-tauri-drag-region`), sauf sur les boutons et champs.
- **Double-clic sur la barre de titre = agrandir/restaurer** (comme sur Mac).
- Taille par défaut 1000×650, minimum 760×480, taille et position mémorisées.
- Redimensionnement par les bords toujours fonctionnel malgré l'absence de bordure système (à vérifier sous Windows).

### 5.2 Les trois boutons (« feux tricolores »)
Placés **en haut à gauche**, alignés verticalement au centre de la barre de titre, à **20 px** du bord gauche.
- Diamètre **12 px**, espacement **8 px** entre chaque.
- Couleurs :
  - Rouge (fermer) : `#FF5F57`, bordure `#E0443E`
  - Jaune (réduire) : `#FEBC2E`, bordure `#DEA123`
  - Vert (plein écran/agrandir) : `#28C840`, bordure `#1AAB29`
- **Survol du groupe** (pas de chaque bouton individuellement) : les trois symboles apparaissent en même temps, couleur sombre semi-transparente `rgba(0,0,0,0.5)` : `×` sur le rouge, `−` sur le jaune, deux petites flèches diagonales opposées sur le vert. Symboles en SVG, nets, ~6 px.
- **Clic enfoncé** : bouton légèrement assombri (`filter: brightness(0.85)`).
- **Fenêtre inactive** (perte du focus) : les trois boutons passent en gris neutre `#DDDDDD` (clair) / `#4D4D4D` (sombre), sans symboles. Ils retrouvent leurs couleurs au survol.
- Accessibilité : `aria-label` (« Fermer », « Réduire », « Agrandir »), navigables au clavier.
- Fonctions :
  - **Rouge** → animation de fermeture (5.3) puis fermeture. Option dans les réglages : « Fermer verrouille et masque l'app » vs « Fermer quitte l'app ». Dans tous les cas, le coffre est verrouillé et la mémoire effacée.
  - **Jaune** → animation de réduction (5.3) puis `minimize()`.
  - **Vert** → `toggleMaximize()` ; avec `Alt` enfoncé → plein écran.

### 5.3 Animations façon macOS
Toutes en **60 fps**, uniquement `transform` et `opacity` (pas de propriétés qui recalculent la mise en page). Respecter `prefers-reduced-motion` (animations réduites à un simple fondu).
- **Ouverture de la fenêtre** : de `scale(0.96) opacity 0` à `scale(1) opacity 1`, 220 ms, courbe `cubic-bezier(0.2, 0.9, 0.3, 1)`.
- **Fermeture (rouge)** : `scale(1) → scale(0.94)` + `opacity 1 → 0`, **180 ms**, `ease-in`, puis appel natif de fermeture/masquage. Rapide et sec, comme sur Mac.
- **Réduction (jaune), effet « génie » simplifié** : le contenu se contracte vers le bas et le centre : `transform-origin: bottom center`, `scaleX 1 → 0.3`, `scaleY 1 → 0.05`, `translateY` vers le bas, `opacity → 0`, **350 ms**, `cubic-bezier(0.4, 0, 0.2, 1)`, puis `minimize()`. Au retour (focus/restauration), animation inverse. Si un vrai effet génie déformé est faisable proprement (clip-path / SVG / WebGL léger), propose-le en option, sinon garde la version simplifiée.
- **Verrouillage** : le contenu se floute (`blur 0 → 20px`) et l'écran de verrouillage apparaît en fondu, 250 ms.
- **Mauvais mot de passe** : le champ **tremble horizontalement** comme la fenêtre de connexion macOS (3 oscillations, 400 ms).
- Apparition des listes : petit décalage en cascade (stagger 20 ms), discret.
- Feuilles modales (création/modification d'entrée) : glissent depuis le haut de la fenêtre comme les « sheets » macOS, fond assombri.

Pour que les animations de fenêtre soient visibles, la fenêtre doit être **transparente** (`transparent: true`) avec le contenu dans un conteneur arrondi. Vérifie le comportement sous Windows 10/11 et propose un repli si la transparence pose problème.

### 5.4 Mise en page (3 colonnes, comme l'app Mots de passe)
1. **Barre latérale** (220 px, effet translucide/flou) : Tous les éléments, Favoris, Identifiants, Notes sécurisées, Étiquettes (liste), Corbeille. En bas : bouton Réglages et bouton Verrouiller. Compteurs gris à droite de chaque catégorie.
2. **Liste** (300 px) : champ de recherche arrondi en haut (icône loupe, `Ctrl/Cmd+F`), puis éléments avec favicon générée (initiale sur pastille colorée — **pas de téléchargement d'icônes depuis Internet**), titre en gras, utilisateur en gris dessous. Sélection en bleu accent arrondi.
3. **Détail** : grande icône + titre, puis champs groupés dans des cartes arrondies façon Réglages (libellé gris à gauche, valeur à droite, bouton copier au survol). Bouton « Modifier » en haut à droite.
- Bouton `+` dans la barre d'outils pour créer une entrée.

### 5.5 Style visuel
- **Police** : pile système `-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", Inter, sans-serif`. Embarquer **Inter** (licence OFL) comme repli. **Ne pas embarquer SF Pro** (licence Apple réservée à ses plateformes).
- Tailles : corps 13 px, titres de section 11 px en majuscules grises, titre de détail 22 px semi-gras.
- Couleur d'accent : bleu système `#007AFF` (clair) / `#0A84FF` (sombre).
- Thème clair : fond fenêtre `#F5F5F7`, cartes `#FFFFFF`, texte `#1D1D1F`, texte secondaire `#86868B`, séparateurs `rgba(0,0,0,0.1)`.
- Thème sombre : fond `#1E1E1E`, cartes `#2C2C2E`, texte `#F5F5F7`, secondaire `#98989D`, séparateurs `rgba(255,255,255,0.1)`.
- Suivre automatiquement le thème du système, avec choix manuel dans les réglages.
- Rayons : 6 px (boutons, champs), 10 px (cartes), 12 px (fenêtre/modales).
- Champs de saisie et boutons au rendu macOS : boutons primaires bleus pleins, secondaires gris clairs, anneau de focus bleu `0 0 0 3px rgba(0,122,255,0.35)`.
- Barres de défilement fines qui n'apparaissent qu'au défilement.
- Pas de dégradés violets, pas d'effets « IA générique » : sobre, aéré, précis au pixel.

### 5.6 Raccourcis clavier
`Ctrl/Cmd+N` nouvelle entrée · `Ctrl/Cmd+F` recherche · `Ctrl/Cmd+L` verrouiller · `Ctrl/Cmd+C` (entrée sélectionnée) copier le mot de passe · `Ctrl/Cmd+B` copier l'utilisateur · `Ctrl/Cmd+G` générateur · `Ctrl/Cmd+,` réglages · `Suppr` mettre à la corbeille · `Échap` fermer une modale · flèches haut/bas dans la liste. Adapter `Ctrl`/`Cmd` selon l'OS et l'afficher correctement dans l'UI.

### 5.7 Icône de l'app
Crée une icône originale (SVG source → toutes tailles via `pnpm tauri icon`) : style « squircle » macOS, par exemple une clé ou un cadenas stylisé sur fond dégradé sobre. Propose 2–3 variantes.

---

## 6. Architecture du code

```
/
├─ src/                     # Front React
│  ├─ components/
│  │  ├─ window/            # TitleBar, TrafficLights, WindowFrame (animations)
│  │  ├─ layout/            # Sidebar, ItemList, DetailPane
│  │  ├─ vault/             # EntryForm, EntryDetail, PasswordField…
│  │  ├─ generator/
│  │  └─ ui/                # Button, Input, Sheet, Toast, Toggle…
│  ├─ screens/              # Onboarding, Lock, Main, Settings
│  ├─ lib/                  # api.ts (appels invoke typés), shortcuts, platform
│  ├─ store/
│  ├─ i18n/                 # fr.json (+ en.json plus tard)
│  └─ styles/               # tokens.css (couleurs, rayons, ombres)
├─ src-tauri/
│  ├─ src/
│  │  ├─ main.rs / lib.rs
│  │  ├─ commands.rs        # commandes Tauri exposées (minimales)
│  │  ├─ crypto.rs          # KDF, AEAD, enveloppe de clé
│  │  ├─ vault.rs           # modèle, (dé)sérialisation, format fichier
│  │  ├─ storage.rs         # écriture atomique, sauvegardes
│  │  ├─ generator.rs
│  │  ├─ session.rs         # état déverrouillé, verrouillage auto, zeroize
│  │  └─ clipboard.rs
│  ├─ capabilities/default.json
│  └─ tauri.conf.json
├─ .github/workflows/       # ci.yml, release.yml
├─ docs/                    # SECURITY.md (modèle de menace), captures
├─ CLAUDE.md
├─ README.md
└─ LICENSE (MIT)
```

Le front n'appelle le backend que via un module `api.ts` typé (une fonction par commande Tauri). Les types partagés sont générés ou maintenus en miroir (propose `specta`/`tauri-specta` si pertinent).

---

## 7. Distribution via GitHub

- `.gitignore` complet : `node_modules`, `target`, `dist`, et **tout fichier de coffre** (`*.pwmv`, `vault*`) — un coffre ne doit **jamais** finir sur GitHub.
- **CI** (`ci.yml`) sur chaque push/PR : lint + tests Rust + tests front sur Windows, macOS, Linux.
- **Release** (`release.yml`) déclenchée par un tag `v*` : utiliser `tauri-apps/tauri-action` pour compiler et attacher à une **Release GitHub (brouillon)** :
  - Windows : `.msi` et `.exe` (NSIS)
  - macOS : `.dmg` universel (Intel + Apple Silicon)
  - Linux : `.AppImage` et `.deb`
- **Mises à jour automatiques** (dernière phase) : `tauri-plugin-updater` avec un fichier `latest.json` publié dans la release. Explique-moi comment générer la paire de clés de signature des mises à jour et comment la stocker dans les secrets GitHub (`TAURI_SIGNING_PRIVATE_KEY`). La clé privée ne doit jamais être commitée.
- **Applications non signées** : explique dans le README, avec captures, comment passer l'avertissement Windows SmartScreen (« Informations complémentaires » → « Exécuter quand même ») et macOS Gatekeeper (clic droit → Ouvrir). Mentionne les options de signature de code payantes pour plus tard.
- Versionnage sémantique, `CHANGELOG.md`.

### README (en français)
Présentation + capture d'écran, fonctionnalités, **téléchargement** (lien vers la dernière Release), installation par OS, premiers pas, section **Sécurité** (comment le coffre est chiffré, ce que l'app ne fait pas, « mot de passe maître perdu = données perdues »), où est stocké le coffre et comment le sauvegarder, compiler depuis les sources, licence, crédits (EFF wordlist, Inter, Lucide).

### docs/SECURITY.md
Modèle de menace simple : contre quoi l'app protège (vol du fichier, ordinateur volé éteint, curieux) et contre quoi elle **ne protège pas** (malware/keylogger sur la machine, ordinateur déverrouillé laissé sans surveillance, mot de passe maître faible). Comment signaler une faille.

---

## 8. Critères d'acceptation (« c'est fini quand… »)
- [ ] Je peux créer un coffre, le fermer, rouvrir l'app et le déverrouiller.
- [ ] Le fichier du coffre ouvert dans un éditeur de texte n'est que du charabia ; aucun mot de passe, titre ou URL lisible.
- [ ] Mauvais mot de passe → tremblement + message, jamais de crash.
- [ ] Les trois boutons ressemblent et se comportent comme sur Mac (survol du groupe, gris quand la fenêtre est inactive, animations de fermeture et de réduction).
- [ ] Verrouillage auto et effacement du presse-papiers fonctionnent.
- [ ] Thèmes clair/sombre corrects, suivent le système.
- [ ] Tous les tests passent en CI sur les 3 OS.
- [ ] Pousser un tag `v0.1.0` produit une Release GitHub avec les installateurs des 3 OS.
- [ ] Un ami peut télécharger, installer et utiliser l'app en suivant uniquement le README.

---

## 9. Plan par phases (propose ta version détaillée, puis on valide)
1. **Fondations** : init Tauri 2 + React + TS + pnpm, lint/format, `CLAUDE.md`, `.gitignore`, git init, CI minimale.
2. **Fenêtre macOS** : fenêtre sans bordure, barre de titre, feux tricolores, déplacement, double-clic, animations d'ouverture/fermeture/réduction, état inactif, macOS natif vs Windows/Linux custom. *Je teste à la main avant de continuer.*
3. **Cœur crypto Rust** : `crypto.rs`, `vault.rs`, `storage.rs` + **tous les tests de la section 4.3**. Aucune UI.
4. **Session & commandes Tauri** : créer/déverrouiller/verrouiller, CRUD des entrées, verrouillage auto, capabilities minimales, CSP.
5. **Écrans** : onboarding, verrouillage, interface principale 3 colonnes, formulaires, recherche, corbeille.
6. **Générateur + presse-papiers**.
7. **Réglages, thèmes, raccourcis, i18n**.
8. **Import/export**.
9. **Finitions** : icône, polish visuel au pixel, accessibilité, `prefers-reduced-motion`, performances.
10. **Audit de sécurité** complet du code (voir section 10) et corrections.
11. **Distribution** : workflow de release, updater, README, SECURITY.md, CHANGELOG, première release `v0.1.0`.

---

## 10. Skills / plugins Claude Code à utiliser
Si ces plugins sont installés, utilise-les activement :
- **frontend-design** (Anthropic) : pour toute l'interface, afin d'obtenir un rendu soigné et non générique.
- **webapp-testing** (Anthropic) : pour tester l'interface React dans un navigateur via Playwright (avec le backend Tauri simulé).
- **Superpowers** : brainstorming → plan → TDD → revue entre les tâches. Applique le TDD en priorité sur la crypto.
- **Trail of Bits skills** : en phase 10, audit de sécurité du code Rust (en particulier l'effacement mémoire des secrets avec `zeroize-audit` s'il est disponible) et des workflows GitHub Actions.
- Commande intégrée **`/security-review`** avant chaque release.

---

## 11. Avant de commencer
Pose-moi les questions nécessaires, au minimum :
1. Nom de l'application (et donc extension du fichier coffre).
2. OS principal sur lequel je vais tester (Windows 10 ou 11 ? Mac Intel ou Apple Silicon ?).
3. Mon nom d'utilisateur GitHub et le nom du dépôt.
4. Comportement par défaut du bouton rouge : quitter, ou masquer dans la barre des tâches/zone de notification.
5. Tailwind ou CSS Modules si tu n'as pas de préférence forte.

Puis présente ton plan détaillé et attends mon feu vert.
