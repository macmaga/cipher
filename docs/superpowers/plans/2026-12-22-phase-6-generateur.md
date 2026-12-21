# Cipher, phase 6 — Générateur et presse-papiers : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Copier utilisateur / mot de passe sans les exposer (effacement auto, formats d'exclusion), ouvrir le site, générer des mots de passe et phrases de passe en Rust, tester la robustesse d'un mot de passe hors ligne.

**Architecture:** Rust : `generator.rs` (+ `wordlist.rs`, liste EFF embarquée) ; `clipboard.rs` (backend `arboard` derrière un trait, empreinte salée, effacement planifié et au verrouillage) ; commandes `generate_password`, `copy_entry_field`, `copy_generated`, `open_entry_url` dans `commands.rs`. Front : fonctions `api.ts` + `ApiClient` + client démo ; `Toast` ; boutons copier/ouvrir dans `DetailPane` ; `GeneratorPanel` (réutilisé en ligne dans `EntrySheet`) ; `GeneratorSheet` avec onglets Générer / Tester (`PasswordTester`).

**Tech Stack:** Rust (`rand` + `OsRng`, `sha2`, `subtle`, `arboard`, `tauri-plugin-opener`, `url`, `zeroize`) ; React 19, TypeScript, CSS Modules, `lucide-react`, `@zxcvbn-ts/*` (déjà là), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-22-phase-6-generateur-design.md` (+ `PROMPT_gestionnaire_mdp.md` §3.1, §4 ; `docs/superpowers/specs/2026-12-21-cipher-design.md`, corrections 4–6 et « Demandes du propriétaire »).

## Global Constraints

- **Aucune crypto ni aléatoire maison** : `rand` avec `OsRng` et tirages uniformes de la bibliothèque (`random_range`, `choose`…), `sha2` pour l'empreinte, `subtle` pour comparer.
- **Le mot de passe d'une entrée ne passe jamais par le JS pour être copié** : `copy_entry_field` reçoit l'id et le champ, lit le secret en Rust (`Zeroizing`) et l'écrit lui-même.
- Formats d'exclusion Windows posés à chaque copie : `ExcludeClipboardContentFromMonitorProcessing`, `CanIncludeInClipboardHistory = 0`, `CanUploadToCloudClipboard = 0` (via `arboard`) ; équivalents Linux/macOS au mieux.
- Effacement : après `clipboard_clear_seconds` (défaut **30**, 0/absent = défaut, borné **5–600**) et à tout verrouillage (manuel, auto, `RunEvent::Exit`), **seulement** si l'empreinte SHA-256(sel ‖ texte) du contenu actuel correspond (sel 16 octets neuf à chaque copie, comparaison en temps constant). Le texte copié n'est jamais conservé ; le texte relu pour comparer est en `Zeroizing`.
- Générateur aléatoire : longueur **8–128** (défaut **20**) ; jeux minuscules `a-z`, majuscules `A-Z`, chiffres `0-9`, symboles `!#$%&*+-=?@^_~.,:;()[]{}` ; ambigus exclus = `0 O 1 l I` ; chaque jeu coché présent au moins une fois (rejet du tirage entier) ; au moins un jeu ; entropie = `longueur × log2(taille du jeu)`.
- Phrase de passe : **4–10** mots (défaut **5**) de la liste EFF large (**7 776** mots) ; séparateurs `-` (défaut), espace, `.`, `_`, `,` ; majuscule initiale de chaque mot en option ; chiffre en option = un chiffre 0–9 ajouté à la fin d'un mot tiré au hasard ; entropie = `mots × log2(7776)` (+ `log2(10) + log2(mots)` avec le chiffre). Option `wordlist`, seule valeur acceptée `"eff_en"` (prévu pour une liste française plus tard).
- Paramètres invalides ⇒ `SessionError::InvalidInput` ; presse-papiers inaccessible ⇒ nouveau `SessionError::ClipboardUnavailable` (code `clipboard_unavailable`, message « Impossible d'accéder au presse-papiers. ») ; jamais de panique ; aucun secret dans une erreur ou un log.
- Ouverture du site : `tauri-plugin-opener` appelé **depuis Rust** ; URL lue dans le coffre, acceptée seulement si `http`/`https` avec hôte ; **aucune** permission `opener:*` dans `capabilities/default.json`.
- Ajouter une commande = `commands.rs` + `generate_handler!` (`lib.rs`) + `COMMANDS` (`build.rs`) + `allow-<kebab>` (`capabilities/default.json`). Commandes qui touchent `SessionState` : `async` via `call`.
- Testeur : zxcvbn côté front uniquement, rien envoyé à Rust ; mot de passe généré et texte testé = état local, vidés à la fermeture, jamais loggés.
- Libellé de force du générateur : < 60 bits « Faible », < 80 « Correct », < 100 « Fort », ≥ 100 « Excellent ».
- UI : valeurs et tokens de la phase 5 (`tokens.css`, primitives `src/components/ui`), textes dans `src/i18n/fr.json`, animations `transform`/`opacity` uniquement, boutons-icônes avec `aria-label`, focus visible ; boutons copier visibles au survol **et** au focus clavier ; fenêtre 760×480 utilisable.
- Les écrans passent par l'`ApiClient` (`useClient()`) ; le client démo implémente les nouvelles méthodes (génération par `crypto.getRandomValues`, copie simulée) et reste absent de `dist/`.
- `pnpm check` vert avant chaque commit ; commits conventionnels terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **L'utilisateur copie autre chose avant la fin du délai** : le presse-papiers n'est pas vidé → test `clear_skips_when_clipboard_changed` (Task 2).
2. **Deux copies successives** : seule la dernière compte, la première minuterie ne vide pas la seconde copie trop tôt → test `second_copy_replaces_pending_clear` (Task 2).
3. **Options extrêmes du générateur** (longueur 8 avec 4 jeux + ambigus exclus, longueur 128, un seul jeu, 4 et 10 mots) : pas de boucle infinie, bornes respectées → tests `random_extremes_respect_options`, `passphrase_bounds` (Task 1).
4. **URL piégée** (`javascript:`, `file:`, `http://` sans hôte, espaces) : refusée sans ouvrir → test `open_url_rejects_non_http` (Task 3).
5. **Verrouillage avec un mot de passe généré ou testé à l'écran** : feuille fermée, valeurs effacées → test `lock_clears_generator_and_tester` (Task 6).

---

### Task 1: Générateur Rust

**Files:** Modify `src-tauri/Cargo.toml` (`rand`), `src-tauri/src/lib.rs`, `src-tauri/src/commands.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src/lib/api.ts` ; Create `src-tauri/src/generator.rs`, `src-tauri/src/wordlist.rs` (la liste est déjà dans `src-tauri/wordlists/eff_large_wordlist.txt`, format `11111<TAB>mot`, 7 776 lignes, vérifiée).

**Interfaces — Produces:**
- `wordlist.rs` : `enum Wordlist { EffEnglish }` (serde `"eff_en"`) ; `fn words(self) -> &'static [&'static str]` (parse `include_str!` une fois, `OnceLock`).
- `generator.rs` : `enum GeneratorOptions` (serde `tag = "mode"`, camelCase) : `Random { length: u32, lowercase: bool, uppercase: bool, digits: bool, symbols: bool, excludeAmbiguous: bool }` | `Passphrase { words: u32, separator: Separator, capitalize: bool, includeNumber: bool, wordlist: Wordlist }` ; `enum Separator { Hyphen, Space, Period, Underscore, Comma }` (serde `"hyphen"`…) ; `struct Generated { password: Zeroizing<String>, entropy_bits: f64 }` ; `fn generate(options: &GeneratorOptions) -> Result<Generated, SessionError>`.
- Commande `generate_password(options: GeneratorOptions) -> Result<GeneratedDto, SessionError>` avec `GeneratedDto { password: String, entropyBits: f64 }` (sync autorisé : ne touche pas `SessionState`).
- `api.ts` : `type GeneratorOptions` (union TS identique), `generatePassword(options): Promise<{ password: string; entropyBits: number }>`.

- [ ] **Step 1: Tests qui échouent** (`generator.rs`, `wordlist.rs`) : `eff_list_has_7776_unique_words`, `random_length_matches`, `random_uses_only_selected_sets`, `random_contains_each_selected_set`, `exclude_ambiguous_removes_them`, `random_extremes_respect_options`, `random_distribution_roughly_uniform` (≥ 200 000 caractères, chaque caractère du jeu à ±10 % de l'attendu), `passphrase_word_count_and_list`, `passphrase_separator_capitalize_number`, `passphrase_bounds`, `entropy_values` (20 caractères, 4 jeux = 86 caractères possibles ⇒ 128,5 bits ; 5 mots = 64,6 bits ; à 0,1 près), `invalid_options_are_rejected` (longueur 7 et 129, 3 et 11 mots, aucun jeu).
- [ ] **Step 2:** `cargo test generator wordlist` → FAIL.
- [ ] **Step 3:** Implémenter (`rand` + `OsRng`), puis la commande et son enregistrement aux 4 endroits ; `generatePassword` dans `api.ts`.
- [ ] **Step 4:** Tests PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(generator): add password and passphrase generator`.

### Task 2: Presse-papiers Rust

**Files:** Modify `src-tauri/Cargo.toml` (`arboard`, `sha2`), `src-tauri/src/dto.rs`, `src-tauri/src/preferences.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src/lib/api.ts` ; Create `src-tauri/src/clipboard.rs`.

**Interfaces — Consumes:** `Session::reveal_password(id) -> Result<SecretText, SessionError>` ; l'entrée en détail pour le nom d'utilisateur (méthode existante de `Session` qui renvoie l'entrée).
**Produces:**
- `trait ClipboardBackend: Send { fn set_secret(&mut self, text: &str) -> Result<(), ClipboardFailure>; fn get_text(&mut self) -> Result<Option<Zeroizing<String>>, ClipboardFailure>; fn clear(&mut self) -> Result<(), ClipboardFailure>; }` ; `ArboardBackend` (formats d'exclusion ; instance conservée pour que le contenu survive sous Linux).
- `struct ClipboardGuard<B>` : `copy(&mut self, text: &str, delay: Duration, now: Instant) -> Result<u64 /*generation*/, SessionError>`, `clear_if_ours(&mut self) -> bool`, `clear_due(&mut self, now: Instant) -> bool` (n'efface que si l'échéance de la copie en cours est passée), état interne `Option<Pending { fingerprint: [u8; 32], salt: [u8; 16], clear_at: Instant }>`.
- `ClipboardState(Arc<Mutex<ClipboardGuard<ArboardBackend>>>)` géré par Tauri ; tic d'effacement : fil dédié toutes les **1 s** appelant `clear_due`.
- Verrouillage ⇒ `clear_if_ours()` dans `lock_vault`, le surveillant d'auto-verrouillage et `RunEvent::Exit`.
- `Preferences.clipboard_clear_seconds: Option<u32>` + `fn clipboard_clear_after(&self) -> Duration` (défaut 30, bornes 5–600).
- `SessionError::ClipboardUnavailable` (code `clipboard_unavailable`).
- Commandes : `copy_entry_field(id: Uuid, field: CopyField /* "username" | "password" */) -> Result<CopyResult, SessionError>` (async via `call`, `Activity::Touch`) ; `copy_generated(text: SecretText) -> Result<CopyResult, SessionError>` ; `CopyResult { clearAfterSeconds: u32 }`.
- `api.ts` : `copyEntryField(id, field)`, `copyGenerated(text)` → `Promise<{ clearAfterSeconds: number }>`.

- [ ] **Step 1: Tests qui échouent** (faux backend en mémoire, horloge injectée) : `copy_sets_text_and_schedules`, `clear_due_clears_when_unchanged`, `clear_skips_when_clipboard_changed`, `second_copy_replaces_pending_clear`, `clear_if_ours_on_lock`, `salt_differs_per_copy`, `backend_failure_maps_to_clipboard_unavailable`, `clear_delay_default_and_bounds`, `copy_entry_field_rejects_note_password_and_missing_entry` (note sécurisée ou entrée absente ⇒ erreur, rien copié).
- [ ] **Step 2:** `cargo test clipboard preferences` → FAIL.
- [ ] **Step 3:** Implémenter ; vérifier l'API d'exclusion d'`arboard` de la version installée pour Windows (et Linux/macOS si elle existe) ; brancher l'effacement au verrouillage et à la sortie ; commandes enregistrées aux 4 endroits ; `api.ts`.
- [ ] **Step 4:** Tests PASS ; `pnpm check` → exit 0. Les tests ne doivent pas toucher le vrai presse-papiers (CI Linux sans affichage).
- [ ] **Step 5:** Commit `feat(clipboard): copy secrets from Rust with auto-clear`.

### Task 3: Ouverture du site

**Files:** Modify `src-tauri/Cargo.toml` (`tauri-plugin-opener`, `url`), `src-tauri/src/lib.rs` (plugin), `src-tauri/src/commands.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src/lib/api.ts`, `package.json` seulement si le plugin l'exige (aucune API JS opener utilisée).

**Interfaces — Produces:** `fn validate_web_url(raw: &str) -> Option<url::Url>` (espaces de bord retirés ; schéma `http`/`https` ; hôte non vide) ; commande `open_entry_url(id: Uuid) -> Result<(), SessionError>` (async, lit l'URL de l'entrée, `InvalidInput` si absente ou refusée, ouvre via l'opener côté Rust) ; `api.ts` : `openEntryUrl(id)`.

- [ ] **Step 1: Tests qui échouent** : `open_url_accepts_http_and_https`, `open_url_rejects_non_http` (`javascript:alert(1)`, `file:///C:/x`, `http://`, `ftp://a.b`, `""`, `"  "`, `data:text/html,x`), `open_url_trims_spaces`.
- [ ] **Step 2:** `cargo test validate_web_url` → FAIL.
- [ ] **Step 3:** Implémenter ; enregistrer le plugin sans permission JS ; commande aux 4 endroits ; `api.ts`.
- [ ] **Step 4:** Tests PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(detail): open entry website from Rust`.

### Task 4: Copier et ouvrir depuis le détail

**Files:** Modify `src/lib/client.ts`, `src/lib/demoClient.ts`, `src/components/layout/DetailPane.tsx` + `.module.css`, `src/components/ui/Card.tsx` si besoin d'un emplacement d'action, `src/i18n/fr.json` ; Create `src/components/ui/Toast.tsx` + `.module.css` ; tests.

**Interfaces — Consumes:** `copyEntryField`, `copyGenerated`, `openEntryUrl`, `generatePassword` (Tasks 1–3). **Produces:** `ApiClient` étendu de ces 4 méthodes (réel + démo : génération démo par `crypto.getRandomValues` avec les mêmes bornes et erreurs `invalid_input`, copie simulée qui renvoie `{ clearAfterSeconds: 30 }`, ouverture simulée) ; `Toast({ message, onDone, durationMs? = 2500 })` (`role="status"`, `aria-live="polite"`) ; `useToast()` ou état local dans `Main`/`DetailPane` (au choix, une seule instance visible).

- [ ] **Step 1: Tests qui échouent** : `copy_username_calls_client_with_id`, `copy_password_never_reveals_in_dom` (le mot de passe n'apparaît pas dans le DOM après copie), `copy_shows_toast_with_delay` (« Copié · effacé du presse-papiers dans 30 s »), `copy_buttons_reachable_by_keyboard`, `open_button_only_for_http_urls`, `copy_error_shows_message`, `no_copy_password_button_without_password`, `demo_generate_respects_bounds`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(detail): copy username and password, open website`.

### Task 5: Générateur dans l'interface

**Files:** Create `src/components/vault/GeneratorPanel.tsx` + `.module.css`, `src/components/vault/GeneratorSheet.tsx` + `.module.css` ; Modify `src/components/layout/ItemList.tsx` (bouton baguette `Wand2` à côté du `+`), `src/screens/Main.tsx` (ouvrir/fermer la feuille), `src/components/vault/EntrySheet.tsx` (baguette dans le champ mot de passe, panneau en ligne), `src/i18n/fr.json` ; tests.

**Interfaces — Produces:** `GeneratorPanel({ onUse?: (password: string) => void })` (mode Aléatoire / Phrase de passe ; options ; résultat monospace ; entropie arrondie à l'entier « ≈ N bits » + libellé de force ; « Régénérer », « Copier » (via `copyGenerated` + toast), « Utiliser » si `onUse`) ; nouveau tirage à chaque changement d'option (réponses tardives ignorées) ; `GeneratorSheet({ open, onClose })` avec onglets accessibles (`role="tablist"`) **Générer** / **Tester** (l'onglet Tester est un emplacement vide jusqu'à la Task 6).

- [ ] **Step 1: Tests qui échouent** : `generator_generates_on_open_with_defaults` (mode aléatoire, 20 caractères), `changing_length_regenerates`, `passphrase_mode_shows_words_options`, `strength_label_from_entropy` (59 → Faible, 60 → Correct, 80 → Fort, 100 → Excellent), `regenerate_requests_new_password`, `copy_generated_uses_client`, `use_fills_entry_password_and_collapses`, `generator_state_cleared_on_close`, `no_set_selected_disables_and_explains`, `wand_button_opens_sheet`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(generator): add generator sheet and inline panel`.

### Task 6: Testeur de mot de passe, documentation

**Files:** Create `src/components/vault/PasswordTester.tsx` + `.module.css` ; Modify `src/components/vault/GeneratorSheet.tsx`, `src/lib/strength.ts` (réutiliser / étendre l'évaluation zxcvbn : score, `guessesLog10`, temps de cassage hors ligne lent, avertissement, suggestions en français), `src/i18n/fr.json`, `README.md` (fonctionnalités + crédit « EFF large wordlist, Electronic Frontier Foundation, licence CC BY 3.0 » avec lien), `CLAUDE.md` (modules `generator`, `wordlist`, `clipboard`, nouvelles commandes, préférence `clipboard_clear_seconds`) ; tests.

**Interfaces — Consumes:** `GeneratorSheet` (Task 5), `StrengthMeter` (phase 5), `strength.ts`.

- [ ] **Step 1: Tests qui échouent** : `tester_shows_score_entropy_and_crack_time`, `tester_shows_french_feedback_for_weak_password` (ex. « azerty »), `tester_empty_shows_nothing`, `tester_never_calls_client` (aucune méthode de l'`ApiClient` appelée), `tester_value_cleared_on_close`, `lock_clears_generator_and_tester` (feuille ouverte sur Générer puis Tester, `vault-locked` ⇒ feuille fermée, aucune valeur restante dans le DOM).
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter ; README et CLAUDE.md.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0 ; `pnpm build` puis `grep -rl "(exemple)" dist/` ⇒ rien.
- [ ] **Step 5:** Commit `feat(generator): add password strength tester and docs`.
