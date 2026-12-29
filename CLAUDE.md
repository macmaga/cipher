# CLAUDE.md — Cipher

## Projet

Cipher : gestionnaire de mots de passe de bureau, **hors ligne**, coffre chiffré localement
(mot de passe maître), UI inspirée de macOS. Distribué via GitHub ; chaque utilisateur crée son
propre coffre. Propriétaire : Macmaga (francophone).

## Stack

- Tauri 2 + Rust (crypto, coffre, session) ; React 19 + TypeScript + Vite ; pnpm.
- Style : CSS Modules + `tokens.css` (thèmes par variables CSS). Animations : Motion. Icônes : Lucide.
- Crypto : `argon2` (Argon2id), `chacha20poly1305` (XChaCha20-Poly1305), `zeroize` + `secrecy`.
- Tests : `cargo test` (Rust), Vitest + Testing Library (front). Lint : ESLint + Prettier, `cargo fmt` + clippy.

## Commandes

- `pnpm install` — dépendances
- `pnpm tauri dev` — app en développement
- `pnpm dev` — **mode démo** : ouvre l'app dans un navigateur avec un faux coffre et des données
  fictives (`createDemoClient`, mot de passe `DEMO_PASSWORD` dans `src/main.tsx`, jamais journalisé). Chargé par `import()`
  seulement si `!isTauri() && import.meta.env.DEV` : **jamais dans le build de production**.
  `?demo=new` démarre sur l'écran de bienvenue, `?demo=locked` sur l'écran de verrouillage,
  `?demo=big` ajoute 5 000 éléments (mesures de vitesse)
  (vérifier : `pnpm build` puis `grep -rl "(exemple)" dist/` ⇒ rien).
- `pnpm admin` — **mode de test** (« Admin / Test ») : vraie app, coffre de test dans
  `.admin-test/` (ignoré par git ; mot de passe et clé dans `identifiants.txt`). Voir plus bas. Construit aussi
  le relais des navigateurs ; `pnpm tauri dev` ne le fait pas (`cargo build --features relay --bin cipher-bridge`
  avant).
- `pnpm tauri build` — build de production
- `pnpm test` — tests front (Vitest) ; `pnpm rust:test` — tests Rust
- `pnpm lint` / `pnpm format` / `pnpm format:check` / `pnpm typecheck` — qualité front
- `pnpm rust:fmt` (`cargo fmt --check`) / `pnpm rust:lint` (`clippy --all-targets -D warnings`)
- **`pnpm check`** — tout : lint, format, typecheck, tests front, build et contrôle de version
  finale, fmt, clippy, tests Rust, puis clippy et tests du mode de test.
  Doit passer avant chaque commit et en fin de phase.
- `cargo clippy` exige que `dist/` existe : lancer `pnpm build` d'abord si besoin.

## Architecture Rust (`src-tauri/src`)

- `crypto`, `format`, `vault`, `storage` : cœur crypto et fichier (phase 3).
- `session` : coffre en mémoire (créer, déverrouiller, verrouiller, entrées, changement de mot
  de passe maître, anti-force brute). `dto` : types envoyés au front (sans secret) et
  `SessionError` (`{code, message, retryAfterMs?}`).
- `commands` : toutes les commandes Tauri + `SessionState(Arc<Mutex<Session>>)` + surveillant
  d'auto-verrouillage (fil, tic 5 s : inactivité `auto_lock_minutes` ou mise en veille ⇒
  verrouille et émet `vault-locked`). Verrouillage aussi à `RunEvent::Exit`.
- `generator` : mots de passe aléatoires et phrases de passe (RNG du système via `rand` 0.10 (`SysRng`)), entropie ;
  commande `generate_password`. `wordlist` : liste EFF large embarquée (`wordlists/`), enum
  `Wordlist` (seule valeur `eff_en`) = **point d'extension** pour une liste française : ajouter une
  variante + son fichier, sans changer les commandes. `clipboard` : copie via `arboard` (formats
  d'exclusion), empreinte SHA-256 salée, effacement planifié et au verrouillage seulement si le
  contenu est inchangé ; commandes `copy_entry_field`, `copy_generated`. Préférence
  `clipboard_clear_seconds` (défaut 30, bornée 5–600). `open_entry_url(id)` : `tauri-plugin-opener`
  appelé **uniquement depuis Rust**, URL http/https validée, **aucune permission `opener:*`** côté JS.
- Front : le testeur de mot de passe (`PasswordTester`, `evaluatePassword` dans `src/lib/strength.ts`)
  tourne dans l'interface, sans appel à l'`ApiClient`, état local vidé à la fermeture.
- **Ajouter une commande** : la déclarer dans `commands.rs`, `generate_handler!` (`lib.rs`), la
  liste `COMMANDS` de `build.rs` **et** `allow-<nom-en-kebab>` dans `capabilities/default.json`,
  sinon le front est refusé à l'exécution.
- `tauri-plugin-single-instance` enregistré en premier : un second lancement remet la fenêtre
  `main` au premier plan.
- `preferences` : `preferences.json` (dossier de données de l'app, snake_case, écriture atomique).
  Champs (camelCase côté front) et défauts : `theme` `system|light|dark` (`system`) ; `accent`
  `blue|graphite|green|orange|red|pink|teal` (`blue`) ; `background`
  `default|mist|slate|sand|forest|dawn` (`default`) ; `windowStyle` `transparent|opaque` ;
  `windowButtons` `windows|apple` (`windows`, appliqué tout de suite, sans effet sur macOS) ;
  `closeBehavior` `quit|hide` (`quit`) ; `lockOnMinimize` (`false`) ; `autoLockMinutes`
  (5, bornes 1–1440, choix proposés 1/2/5/10/15/30/60) ; `clipboardClearSeconds` (30, bornes
  5–600, choix 10/30/60/120). Fichier absent ou abîmé, champ de mauvais type ou valeur inconnue
  ⇒ défaut, jamais d'erreur au démarrage. Délais : `0` ⇒ défaut ; hors bornes ⇒ ramené à la
  borne (`auto_lock_after`, `clipboard_clear_after` : c'est le délai réellement appliqué) ; le
  front reçoit (`to_dto`) le choix proposé le plus proche (le plus petit en cas d'égalité), qui
  peut donc différer d'une valeur éditée à la main (1440 min appliqué, « 60 min » affiché).
  Valeur hors des choix envoyée par le front ⇒ `invalid_input`.
- Commandes de réglages : `get_preferences`, `update_preferences` (patch partiel validé, écrit,
  puis délai de verrouillage appliqué à chaud ; le style de fenêtre passe par `set_window_style`
  et `restart_app`), `app_info` (nom, version), `vault_location`, `open_vault_folder` et
  `open_source_page` (chemin / URL `https://github.com/macmaga/cipher` fixés en Rust, aucune
  permission `opener:*` pour le JS), `close_main_window` (bouton fermer).
- `recovery` : clé de récupération (160 bits, base32 de Crockford, 8 groupes de 4). Le format de
  coffre **v2** (`format.rs`) enveloppe la DEK une seconde fois avec elle ; sans clé, le fichier
  reste en v1, toujours lisible. Tout changement de DEK (mot de passe maître, réinitialisation,
  remplacement de clé) réécrit les `.bak` et désactive l'ancienne clé. Commandes :
  `has_recovery_key`, `begin_recovery_key` (la clé, montrée une fois, inactive),
  `confirm_recovery_key` (8 derniers caractères, ou clé entière collée ⇒ active), `recover_vault` (clé + nouveau
  mot de passe, écran de verrouillage, ralentie comme le déverrouillage), `archive_vault` (coffre
  et `.bak` **déplacés** dans `archive-<ms>`, jamais supprimés). `begin_recovery_key(null)` n'est
  accepté qu'une fois, juste après la définition du mot de passe maître ; un mot de passe fourni
  est toujours vérifié. Le bouton « Copier » passe par `copy_recovery_key` : Rust copie **sa** clé en attente,
  effacée après 60 s ou au verrouillage ; la sélection native reste bloquée. À la saisie, espaces,
  retours à la ligne et tirets de toute sorte sont ignorés (`is_noise`).
  Front : `RecoveryKeyPanel`, `ForgotPassword`, `RecoveryCard` (Réglages › Sécurité),
  `RecoveryBanner` (coffre sans clé). `tests/fixtures/vault-v1.bin` : coffre de **test**.
- **Coffre abîmé** : `open_automatic_backup` (mot de passe) essaie le coffre, puis `.bak1..3` ; la
  première sauvegarde qu'il ouvre remplace le coffre, le fichier abîmé est d'abord copié dans
  `damaged-<ms>`. Un coffre qui s'ouvre n'est jamais remplacé, l'erreur reste la même et le
  ralentissement est celui du déverrouillage. Front : `AutoBackup`, proposé après deux refus.
- **Changement de clés** (mot de passe maître, clé de récupération) : `save_with_new_keys` prépare les
  sauvegardes sous les nouvelles clés (`vault.cipher.bakN.next`), écrit le coffre, puis les met en place
  (`storage::finish_staged_backups`). `bak1.next` est écrit et mis en place en dernier : sa présence dit
  qu'il reste du travail, repris à chaque déverrouillage et enregistrement. `old_backups_remain`
  ⇒ `OldBackupsBanner`.
- **Secrets en mémoire** : `Key` et `RecoveryKey` sont dans une `Box` (un déplacement ne recopie pas la
  clé) ; tout texte secret (DTO compris) est un `SecretText` ; un tampon qui en reçoit est dimensionné
  avant (`to_json`), car un tampon qui grandit laisse des copies.
- `email` : adresse vérifiée et lien de réinitialisation (15 min, usage unique), exigé par
  `Session::recover` **en plus** de la clé si une adresse est enregistrée. Ce n'est pas une protection
  cryptographique. Envoi par le trait `LinkService` ; **seul le mode de test en a un** : dans la
  version finale `email_status` répond `available: false`, l'interface ne montre rien et il n'y a
  aucun réseau. Adresse dans `email.json` (à côté du coffre, masquée pour le front, déplacée avec
  l'archive) ; demandes en mémoire seulement. Service en panne : la première demande échouée date la
  panne (`outage_since`, même fichier) ; un nouvel échec au moins 24 h plus tard autorise la clé
  seule pendant 15 min (`keyAlone`, `keyAloneAt`). Commandes : `email_status` (sondée toutes les 2 s,
  passive), `send_verification_email` (mot de passe maître exigé pour remplacer une adresse),
  `send_reset_email`. Front : `useEmailStatus`, `EmailSetup`, `EmailCard`, `ForgotPassword`.
- Import et export : `transfer` (CSV en mémoire : Chrome, Firefox, Bitwarden ; 20 Mo et 20 000 lignes
  au plus), `files` (lecture bornée, écriture atomique, dossier du coffre refusé), `import_export`
  (commandes et boîtes de fichier, `tauri-plugin-dialog` appelé **uniquement depuis Rust**, **aucune
  permission `dialog:*`**, jamais avec le verrou de session tenu). Le fichier choisi attend dans
  `Session` (`pending_import`), oublié à l'annulation et au verrouillage ; le front ne reçoit que le
  nom du fichier, des nombres et des numéros de ligne. Une sauvegarde importée ajoute les éléments
  absents (par identifiant), n'en remplace aucun ; `open_backup` n'est accepté que sans coffre ni
  `.bak`. Ses essais de mot de passe ont leur propre ralentissement (`import_throttle`). L'export en
  clair exige le mot de passe maître à chaque fois (`export_grant`, un seul usage). Limite : les
  petits tampons internes de la bibliothèque `csv` ne sont pas effacés. Front : `TransferSection`, `CsvCard`
  (Réglages › Import et export), `OpenBackup` (écran de bienvenue).
- **Import guidé depuis un navigateur** (`browser_export`, Windows, version 0.3.0) : Cipher ne lit **jamais** les
  mots de passe rangés par un navigateur ; la personne les exporte elle-même. `export_browsers` (ceux que le
  registre connaît), `open_browser_export` (ouvre le navigateur ; seul Firefox accepte d'ouvrir sa page, pour les
  autres l'adresse est copiée), `find_browser_export` (sondée toutes les 1,5 s, passive : un `.csv` nouveau, fini
  d'écrire, du bon format, dans Téléchargements ; 15 min au plus, arrêtée par `cancel_import` ou le verrouillage),
  `delete_import_file` (seulement le fichier importé et inchangé, effacé pour de bon). Le verrou `ImportFiles` se
  prend avant celui de session. Front : `CsvCard`. Essai : `CIPHER_TEST_DOWNLOADS` (mode de test seulement).
- **Remplissage dans le navigateur** (`browser/`, Windows seulement, option éteinte par défaut ; depuis la
  version 0.2.0) : l'extension parle au relais `cipher-bridge.exe` (`src/bin`, lancé par le navigateur), qui
  transmet à Cipher par un canal nommé Windows réservé au compte de l'utilisateur (`channel`). Aucun port
  réseau. `service` décide de tout ; `site` compare les adresses (seule l'adresse exacte est remplie, une
  autre adresse du même site demande un oui dans Cipher) ; `links` garde les navigateurs reliés
  (`browsers.json` : empreinte du jeton, jamais le jeton), déplacé avec l'archive du coffre ; `protocol` :
  messages de 64 Kio au plus, champs inconnus refusés. `switch` : canal et inscription (`registration` :
  deux clés HKCU et deux fichiers) n'existent que si l'option est allumée. Une réponse porte la clé de la
  question affichée. Identifiants de l'extension : `extension/ids.json` (version finale et mode de test
  différents). Front : `BrowsersSection`, `BrowserRequestDialog`. Commandes : `browser_status`,
  `set_browser_fill`, `unlink_browser`, `browser_request`, `answer_browser_request`,
  `open_extension_folder` ; événement `browser-request` (sans contenu).
- **Extension** (`extension/`, TypeScript sans React, textes dans `src/fr.json`) : `node extension/build.mjs`
  (`pnpm ext:build`, lancé par `pnpm build`) écrit `extension/dist/chromium`, livré avec Cipher sous
  Windows (`tauri.windows.conf.json`), et `firefox`, même code avec un autre manifeste (à faire signer par
  Mozilla à chaque version : [docs/firefox.md](docs/firefox.md)) ; avec `test`, `chromium-test` et `firefox-test` pour le mode de test. Jeton dans `token-store`
  (IndexedDB) : jamais dans `chrome.storage`, lisible depuis les pages sous Firefox. `background-core` :
  un seul relais, une question à la fois, jeton jamais donné à une page ; l'adresse vient de `sender`. Le mot
  de passe n'est envoyé qu'en réponse à la page qui le demande. `content/fields` cherche les champs (dans le
  doute, rien), `content/menu` et `content/guard` : menu en racine fermée, vrai clic exigé, fermé si la page
  le cache ou le couvre (Firefox ne dit pas ce qu'il dessine : `guard` cherche aussi dans les racines fermées).
  Aucun appel réseau : vérifié par `check-release.mjs` et par la CSP du manifeste.
  Essai réel : `node scripts/try-extension.mjs` dans un **terminal ordinaire** (Edge ne démarre pas depuis
  l'application Claude), Firefox compris, coffre de test seulement ; `--pause` essaie aussi après la mise en
  veille de l'extension ; `--pages` sert les pages d'essai pour un essai à la main.
- **Fenêtre** (`window.rs`) : remplissage automatique du moteur web désactivé, navigation limitée aux
  pages de Cipher (`is_own_page`), aucune nouvelle fenêtre.
- **Permissions** : jamais de `:default` dans `capabilities/default.json` ; `src/capabilities.test.ts`
  tient la liste exacte.
- **Fichiers** : `write_file_atomic` et `create_private_dir` les réservent au propriétaire (Unix).
- Barre de titre : 32 px (`--titlebar-height`), boutons `WindowButtons` au choix
  (`windows` à droite, `apple` à gauche ;
  l’icône « Restaurer » suit `onResized`) ; macOS garde ses boutons natifs. Les feuilles s’ouvrent
  sous la barre, qui reste déplaçable. Déplacement et double-clic : `data-tauri-drag-region`.
- **Jamais de fondu ni de mise à l’échelle du cadre** (`WindowFrame`) à l’ouverture, la réduction ou la
  fermeture : cela montrait la page vide derrière (flash blanc). `window.rs` donne à la fenêtre native
  le thème et la couleur `--window-bg` (test : valeurs identiques à `tokens.css`).
- **Style transparent** : sous Windows, effet acrylique (flou de ce qui est derrière ; Mica ne montre que
  le fond d'écran). La fenêtre native doit recevoir la couleur `(0, 0, 0, 0)`, sinon Windows laisse du
  blanc. `keep_effect_when_inactive` garde le flou quand la fenêtre n'est plus active. Il dépend des
  « Effets de transparence » de Windows. Front : les surfaces pleine fenêtre utilisent `--pane-bg` et
  `--pane-sidebar-bg` (transparentes dans ce style, voir `global.css`), jamais `--bg` ; cartes,
  feuilles et champs restent opaques. Capture : `Page.captureScreenshot` ne montre pas le flou.
- Bouton fermer : commande `close_main_window` (verrouille, vide le presse-papiers, puis quitte ou
  masque selon `close_behavior`, renvoie `quit|hidden|shown`). `tray` : icône de zone de
  notification (« Afficher Cipher », « Verrouiller », « Quitter »), présente seulement si
  `close_behavior = hide` (créée au démarrage, synchronisée par `update_preferences`, assurée
  avant chaque masquage). Le front n'a plus `core:window:allow-close`. « Verrouiller à la
  réduction » : fait en Rust (`on_main_window_event`, état réduit lu sur `Resized`/`Focused`),
  pour toute réduction (bouton, Win+↓, barre des tâches).

## Mode de test (« Admin / Test »)

- Développement seulement. Rust : fonction Cargo `admin-test` (`src-tauri/src/admin_test.rs`),
  refusée par `compile_error!` hors `debug_assertions`. Front : `src/admin/`, chargé par `import()`
  si `import.meta.env.DEV` et mode Vite `admin-test`. Ses commandes et sa capability ne sont
  déclarées que dans `tauri.admin-test.conf.json` et sous la fonction Cargo (`build.rs`).
- `data_dir()` (`lib.rs`) donne le dossier du coffre et des préférences : en mode de test, toujours
  `<projet>/.admin-test`. `ensure_test_vault` refuse tout autre dossier. Aucune commande n'ouvre un
  coffre ni ne renvoie de secret : après « Remplir » ou « Vider », il est verrouillé.
- `scripts/check-release.mjs` (lancé par `pnpm build`, donc par `pnpm tauri build` et la CI) échoue si
  une trace du mode de test ou de la démo est dans `dist/` ; avec un chemin, il lit aussi un
  programme compilé. Ajouter un marqueur pour chaque nouvelle commande de test.
- Exception i18n : textes dans `src/admin/strings.ts`, car `fr.json` part dans la version finale.
- Emails : `admin_test/fake_mail.rs` joue le serveur **et** la boîte de réception, en mémoire, sans
  réseau. Le panneau montre les emails, ouvre leur lien (fausse page web avec « Confirmer »), peut
  faire expirer les liens, simuler une panne et l'avancer de 24 h.

## Publier une version

- `release.yml` : un tag `v*` fabrique les installateurs Windows et Linux et prépare une version **en
  brouillon** ; une personne la publie. Lancé à la main, il fabrique seulement ; le Mac
  universel se demande avec `-f mac=macos-latest` (puce Apple) ou `-f mac=macos-26-intel`. Le Mac est à part, car GitHub n'en a
  pas toujours un de libre (décision du propriétaire pour la 0.2.0) : pour l'ajouter à une version, lancer
  `release.yml` à la main sur son tag avec ce choix, puis une personne ajoute le `.dmg` et son empreinte dans
  `SHA256SUMS.txt`, et corrige les textes « Sur Mac » (`README.md`, `CHANGELOG.md`). Il installe
  et ouvre Cipher sur chaque système (image de l’écran gardée 7 jours, `screen-*`). Aucun cache ;
  seule la tâche `draft` peut écrire, sans exécuter le code des bibliothèques.
- Avant un tag : même version dans `package.json`, `tauri.conf.json` et `Cargo.toml` (vérifié par
  `check-release.mjs`), une section `## x.y.z` dans `CHANGELOG.md` (elle devient le texte de la version),
  `node scripts/third-party.mjs` (licences des bibliothèques), et `/security-review`.
- Le relais n'est fabriqué que sous Windows : fonction Cargo `relay`, allumée par `tauri.windows.conf.json`
  (pour un Mac universel, Tauri n'assemble que le programme principal et la fabrication échouerait).
  `scripts/check-relay.mjs` interroge le relais installé. L'extension pour Firefox sort dans
  `extension-firefox` ; une personne la fait signer et l'ajoute au brouillon.
- `src-tauri/installer/` : textes français et question de confirmation du désinstallateur Windows, qui
  peut effacer le dossier du coffre. À comparer avec ceux de Tauri à chaque mise à jour de sa CLI.
- Ne jamais publier un programme compilé sur un ordinateur personnel : il contient le chemin de son dossier
  (`check-release.mjs` le refuse sur GitHub).
- Pas de mise à jour automatique ni de signature payante (décision du propriétaire pour la 0.1.0).

## Règles de sécurité NON NÉGOCIABLES

- **Aucune crypto maison** : uniquement des bibliothèques reconnues, paramètres recommandés.
- **Zéro réseau** en V1 (hors vérification de mise à jour désactivable). Pas de télémétrie,
  d'analytics, ni de police/script chargé depuis Internet : tout est embarqué.
- Mot de passe maître et clé de chiffrement **ne quittent jamais le processus Rust** et ne sont
  jamais écrits sur disque, dans les logs ou dans les messages d'erreur.
- Le front ne reçoit que ce qui est affiché. Le mot de passe d'une entrée n'est demandé à Rust
  que sur « afficher », « copier » ou « remplir » (navigateur relié, après un vrai clic).
- **Canal des navigateurs** : jamais de port réseau ; Cipher refait lui-même le contrôle d'adresse ; aucun
  mot de passe dans la liste des comptes ; coffre verrouillé ⇒ rien d'autre que « verrouillé ».
- Secrets en mémoire Rust dans `Secret`/`Zeroizing`, effacés au verrouillage. Limite assumée :
  certaines copies intermédiaires (sérialisation JSON) ne sont pas garanties effacées ; effacement
  au mieux, audit `zeroize-audit` en phase 10, limite écrite dans `docs/SECURITY.md`.
- **Schéma** : Argon2id, sel 16 octets, paramètres dans l'en-tête (défaut m=64 Mio, t=3, p=4,
  calibrés par mesure pour ~0,5–1 s). DEK aléatoire de 32 octets chiffrée par la KEK dérivée
  du mot de passe. XChaCha20-Poly1305, **nonce aléatoire de 24 octets neuf à chaque sauvegarde**,
  en-tête (magic `CPHR`, version, KDF, sel) en AAD.
- Mauvais mot de passe ou fichier altéré : **même erreur générique**, jamais de panique.
- Écriture atomique (tmp, `fsync`, rename) ; sauvegardes `vault.cipher.bak1..3`.
- **Tauri restrictif** : capabilities minimales, CSP stricte (`default-src 'self'`, `connect-src ipc: http://ipc.localhost`, aucun `unsafe-inline`), pas d'accès
  générique au système de fichiers depuis le JS. Devtools/« Inspecter » désactivés en release.
- **Ouverture d'URL** : `tauri-plugin-opener` (pas de `shell:open`), uniquement URL http/https
  validées côté Rust.
- **Import/export** : `tauri-plugin-dialog` pour choisir le fichier ; lecture/écriture faites
  **en Rust**, jamais en JS.
- **Presse-papiers Windows** : poser les formats d'exclusion
  (`ExcludeClipboardContentFromMonitorProcessing`, `CanIncludeInClipboardHistory = 0`,
  `CanUploadToCloudClipboard = 0`) via Win32 depuis Rust ; comparer par empreinte, jamais par
  copie du secret. `Ctrl+C` copie le mot de passe seulement si le focus est sur liste/détail
  sans texte sélectionné.
- Ne jamais commiter de coffre ni de clé (`*.cipher`, `*.bak*`, `*.key`, `.env*`).

## Tests de sécurité obligatoires (Rust)

Aller-retour identique ; mauvais mot de passe = erreur sans panique ; 1 octet modifié = erreur ;
deux sauvegardes = nonces différents ; changement de mot de passe maître (ancien refusé, nouveau
accepté, données intactes) ; clé de récupération (ancienne clé refusée, v1 lisible) ; générateur (longueurs, jeux de caractères, aucun caractère exclu, distribution grossièrement uniforme sur un gros échantillon) ; fichier
tronqué/vide/version inconnue = erreur propre.

## Conventions

- Code, commentaires, identifiants : **anglais**. UI et README : **français** (i18n prévue,
  `src/i18n/fr.json`, anglais plus tard).
- **i18n** : toute chaîne d'interface passe par `src/i18n` (`import { t, format } from "…/i18n"`,
  `t.section.clé`, `format(t.x, { seconds })` pour les `{variables}`) ; jamais d'import direct de
  `fr.json` (test `no_direct_fr_json_imports_outside_i18n`). Ajouter une langue : créer
  `src/i18n/<code>.json` (mêmes clés que `fr.json`), l'ajouter à `CATALOGS`, `LOCALES` et
  `INTL_LOCALES` (balise BCP 47) dans `src/i18n/index.ts` ; `setLocale` exige ensuite un nouveau
  rendu (clé sur la racine). Dates et tris passent par `intlLocale()`, jamais par une locale
  écrite en dur (test `no_hard_coded_locales_outside_i18n`).
- Le front appelle Rust uniquement via `src/lib/api.ts` (une fonction typée par commande).
  Les écrans passent par l'interface `ApiClient` (`src/lib/client.ts`) injectée par
  `ClientProvider` / `useClient()` : `realClient` sous Tauri, client démo en dev/tests.
- Dossiers front : `src/screens/` (Onboarding, Restore, Lock, Main ; `App.tsx` choisit l'écran
  selon le statut du coffre), `src/store/` (`VaultStore` : statut, résumés d'entrées, sélection ;
  jamais de mot de passe), `src/components/ui|layout|vault|window|settings` (primitives,
  3 colonnes, feuille/champs d'entrée, cadre de fenêtre, panneau Réglages).
- **Icône** : source `src/assets/app-icon.svg` (aussi affichée par `AppIcon`) ; après un changement,
  `pnpm tauri icon` vers un dossier temporaire, puis copier les fichiers déjà présents dans
  `src-tauri/icons` (`icon.icns` : dessin réduit avec une marge).
- **Liste** : `ItemList` ne dessine que les lignes visibles ; hauteur de ligne fixe (`ROW_HEIGHT`).
- **Accessibilité** : `src/a11y.test.tsx` passe axe sur les écrans. Contraste élevé
  (`forced-colors`) et mouvements réduits : règles communes dans `global.css` ; toute sélection
  montrée par la seule couleur de fond doit avoir sa règle `forced-colors`.
- **Thèmes** : `src/lib/theme.ts` pose `data-theme` (`system` ⇒ suit `prefers-color-scheme`),
  `data-accent` et `data-background` sur `<html>` ; les couleurs vivent dans
  `src/styles/tokens.css` (par attribut). `bootstrapPreferences` lit les préférences **avant**
  le premier rendu (pas d'éclair) ; `PreferencesProvider` / `usePreferences()` les exposent ;
  un réglage est appliqué tout de suite (optimiste), puis enregistré (`update_preferences`), et
  revient en arrière si l'enregistrement échoue. `src/styles/palette.test.ts` vérifie sur les
  vraies valeurs de `tokens.css` le contraste ≥ 4,5:1 de toutes les combinaisons accent × fond ×
  thème et l'absence de teinte violette (250°–320°) : le garder vert en ajoutant une couleur.
  Aucune exception : le gris secondaire clair est `#636368` (au lieu de `#86868B` dans la spec, foncé
  avec l'accord du propriétaire). Le bleu par défaut est `#0071E3` (foncé à la demande du
  propriétaire : texte blanc à 4,7:1). `--accent` sert aux aplats, `--accent-text` aux textes et
  icônes colorés ; de même `--warning`, `--danger`, `--success*` (icônes, traits,
  aplats) et `--warning-text`, `--danger-text`, `--success-text` (mots).
- **Réglages** : `SettingsPanel` (panneau plein cadre dans la fenêtre, fermé au verrouillage) ;
  sections déclarées dans `src/components/settings/sections.ts`.
- **Dialogues** : `useDialogFocus` (feuilles, confirmations, Réglages) inscrit chaque dialogue
  ouvert dans la pile de `src/lib/dialogStack.ts` : seul le dialogue du dessus réagit à Échap et
  Tab ; `hasOpenDialog()` dit si l'un est ouvert (lu par `shortcuts.ts`).
- **Verrouillage pendant un changement de mot de passe maître** : le succès est noté dans
  `VaultStore` (`passwordChanged`, gardé au verrouillage, effacé au déverrouillage suivant) et
  l'écran de verrouillage l'annonce une fois.
- **Raccourcis** (`src/lib/shortcuts.ts`, `useGlobalShortcuts` branché dans `Main`) : `Cmd`
  sur macOS, `Ctrl` ailleurs (`shortcutLabel` : « ⌘N » / « Ctrl+N ») ; `N` nouvel élément,
  `F` recherche, `L` verrouiller, `C` copier le mot de passe, `B` copier l'utilisateur,
  `G` générateur, `,` réglages, `Suppr` (et `⌘⌫` sur macOS) corbeille, après la même confirmation que le bouton — en corbeille, la
  confirmation de suppression définitive existante ; Échap est géré par les dialogues, les
  flèches par la liste. Aucun raccourci si le coffre n'est pas déverrouillé, si un dialogue est
  ouvert ou si le focus est dans un champ (input/textarea/select/contenteditable). `C`, `B` et
  `Suppr` n'agissent que si le focus est dans la liste (la `listbox`, pas sa barre d'outils) ou
  le détail (`data-shortcut-scope="entries"`), `C`/`B` seulement sans texte sélectionné ; sinon
  pas de `preventDefault` (copie native). Pour que ce soit le cas quand une entrée est
  sélectionnée, `Main` rend le focus à la liste (si elle existe) après un clic sur un filtre de
  la barre latérale, à la fermeture d'une feuille ou des Réglages, et au déverrouillage. Copie
  et corbeille réutilisent le code des boutons du détail (`DetailPaneHandle`). Section
  Réglages › Raccourcis : `SHORTCUT_IDS`.
- Toute commande Tauri qui touche `SessionState` doit être `async` ou passer par `spawn_blocking`
  (helper `call` de `commands.rs`) : jamais sur le thread principal (Argon2 tient le verrou).
- Commits conventionnels (`feat:`, `fix:`, `chore:`…), avec le trailer `Co-Authored-By`.
- **TDD obligatoire sur la crypto** (test d'abord, le voir échouer, puis implémenter).
- Pas de travail hors périmètre de la phase en cours.
- **S'arrêter à la fin de chaque phase** : dire ce qui est fait, comment tester, et attendre le
  « ok » du propriétaire avant la suivante.
- Si une instruction est techniquement mauvaise ou dangereuse, le dire et proposer mieux.
- Mettre ce fichier à jour quand quelque chose change.

## Phases

1 Fondations · 2 Fenêtre macOS · 3 Cœur crypto Rust · 4 Session et commandes Tauri · 5 Écrans ·
6 Générateur + presse-papiers · 7 Réglages/thèmes/raccourcis/i18n · 8 Import/export · 9 Finitions ·
10 Audit sécurité · 11 Distribution (release v0.1.0).

## Références

- Spec (référence) : [PROMPT_gestionnaire_mdp.md](PROMPT_gestionnaire_mdp.md)
- Design (l'emporte en cas de conflit) : [docs/superpowers/specs/2026-12-21-cipher-design.md](docs/superpowers/specs/2026-12-21-cipher-design.md)
- Récupération du coffre (clé, puis email) : [docs/superpowers/specs/2026-12-22-recuperation-coffre-design.md](docs/superpowers/specs/2026-12-22-recuperation-coffre-design.md)
- Sécurité : [docs/SECURITY.md](docs/SECURITY.md) (à tenir à jour), audits : [docs/audit-2026-12-22.md](docs/audit-2026-12-22.md), [docs/audit-2026-12-24.md](docs/audit-2026-12-24.md).
  GitHub Actions : actions fixées par empreinte ; `audit.yml` lance `pnpm audit` et `cargo audit`.
- Extension pour Firefox, signature par Mozilla : [docs/firefox.md](docs/firefox.md)
- Remplissage dans le navigateur : [docs/superpowers/specs/2026-12-23-remplissage-navigateur-design.md](docs/superpowers/specs/2026-12-23-remplissage-navigateur-design.md)
- Import guidé depuis les navigateurs : [docs/superpowers/specs/2026-12-29-import-navigateurs-design.md](docs/superpowers/specs/2026-12-29-import-navigateurs-design.md)
- Plans : [docs/superpowers/plans/](docs/superpowers/plans/)
