# Remplissage dans le navigateur (0.2.0) : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sur la page de connexion d'un site, Cipher propose les comptes de ce site et les remplit en un clic, dans Chrome, Edge, Brave, Opera, Opera GX et Firefox, sous Windows.

**Architecture:** L'extension (`extension/`) parle à `cipher-bridge.exe` par la messagerie native du navigateur. Le relais transmet à Cipher par un canal nommé de Windows réservé à l'utilisateur. Cipher (`src-tauri/src/browser/`) décide de tout : liaison, adresse, limite, remplissage.

**Tech Stack:** Rust (existant, plus `psl` pour les suffixes de domaines embarqués et `windows`, déjà présent, pour le canal et le registre) ; TypeScript, Vite et Vitest (existants) ; Manifest V3.

**Spec:** `docs/superpowers/specs/2026-12-23-remplissage-navigateur-design.md`

## Global Constraints

- Aucun réseau : ni port local, ni appel de l'extension. Le canal refuse les connexions distantes.
- Le mot de passe maître ne se tape que dans Cipher. Un mot de passe n'est envoyé que pour `fill`, un seul à la fois.
- Option désactivée par défaut. Désactivée, il n'y a ni canal ouvert, ni clé de registre.
- Message : 64 Kio au plus. Jeton : 32 octets aléatoires ; Cipher garde son SHA-256. Code de liaison : 6 chiffres, valable 2 min, un seul en attente. Dix `fill` par minute au plus.
- `accounts` et `hello` n'agissent pas sur le verrouillage automatique (`Activity::Passive`) ; `fill` le repousse (`Activity::Touch`).
- L'extension n'envoie que l'origine de la page (schéma, hôte, port), jamais le chemin ; elle la lit dans `sender`, pas dans la page.
- Ni mot de passe, ni jeton, ni adresse, ni identifiant dans un journal ou une erreur. Textes secrets en `SecretText`, tampons dimensionnés avant (`to_json`).
- Mode de test : ses propres noms (`com.macmaga.cipher.test`, canal et identifiant d'extension différents). Il ne peut pas joindre un vrai coffre, et rien n'en reste dans la version finale (`check-release.mjs`).
- Registre : seulement les clés `…\NativeMessagingHosts\com.macmaga.cipher` de Cipher, sous `HKCU\Software\Google\Chrome` et `HKCU\Software\Mozilla`.
- Hors Windows : le code compile, la section Réglages › Navigateurs est absente.
- UI en français par `src/i18n` ; textes de l'extension dans `extension/src/fr.json`. Code et commentaires en anglais.
- TDD ; `pnpm check` vert avant chaque commit ; trailer `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Rien n'est envoyé sur GitHub (dépôt public) sans l'accord du propriétaire.

## Review Focus

1. **Faux site ressemblant** (`github.com.evil.test`, `evil-github.com`, `github.com@evil.test`, domaine en caractères proches) : rien n'est proposé → `lookalike_hosts_never_match` (Task 1).
2. **Coffre qui se verrouille entre la liste et le clic** : aucun mot de passe, le menu dit « verrouillé » → `fill_after_lock_returns_locked` (Task 4).
3. **Page qui change d'adresse entre la liste et le clic** : l'adresse est relue au clic → `fill_uses_the_origin_at_click_time` (Task 9).
4. **Formulaire d'inscription ou de changement de mot de passe** : aucun menu sur un champ `new-password` → `no_menu_on_new_password_fields` (Task 9).
5. **Cipher fermé, tué ou mis à jour pendant que le navigateur est ouvert** : l'extension se reconnecte au clic suivant → `reconnects_after_the_relay_stops` (Task 8).

---

## Étape 2 : Cipher et le relais

### Task 1: Adresses

**Files:** Create `src-tauri/src/browser/mod.rs`, `src-tauri/src/browser/site.rs`. Modify `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml` (`psl`).

**Interfaces — Produces:** `struct Origin` ; `Origin::parse(raw: &str) -> Option<Origin>` (http/https seulement, sans identifiants) ; `Origin::to_url(&self) -> String` ; `enum SiteMatch { Exact, SameSite }` ; `fn match_site(entry_url: &str, page: &Origin) -> Option<SiteMatch>`.

- [ ] **Step 1: Tests qui échouent**
  - `exact_host_matches_with_or_without_www` : `https://github.com/login` et `github.com` ⇒ `Exact` pour `https://github.com` et `https://www.github.com`.
  - `subdomain_is_same_site_only` : `google.com` pour `accounts.google.com`, et l'inverse ⇒ `SameSite`.
  - `lookalike_hosts_never_match` : les quatre cas du Review Focus ⇒ `None`.
  - `public_suffixes_are_not_sites` : `a.co.uk` / `b.co.uk`, `x.github.io` / `y.github.io` ⇒ `None`.
  - `https_entry_never_matches_http_page` ; `http_entry_matches_https_page` ⇒ `Exact`.
  - `ports_must_match` : `https://a.test:8443` pour `https://a.test` ⇒ `None`. `ip_addresses_match_exactly_only`.
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml browser::site` → FAIL.
- [ ] **Step 3:** Implémenter avec `url` (hôte normalisé, punycode) et `psl`.
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat(browser): match an entry with a web page`.

### Task 2: Messages

**Files:** Create `src-tauri/src/browser/protocol.rs`.

**Interfaces — Produces:** `read_message(&mut impl Read) -> io::Result<Option<Zeroizing<Vec<u8>>>>` et `write_message(&mut impl Write, &[u8]) -> io::Result<()>` (longueur `u32` petit-boutiste, puis JSON ; `MAX_MESSAGE = 65_536`) ; types serde `snake_case`, étiquette `type` :
- `Request` : `hello { token? }`, `link { browser }`, `link_status`, `accounts { token, page }`, `fill { token, page, id }`.
- `Response` (coffre verrouillé ou navigateur non relié : `state`, quelle que soit la demande) : `state { state: closed|unlinked|locked|ready }`, `link_code { code }`, `linked { token }`, `link_refused`, `link_waiting`, `accounts { accounts: [{ id, title, username, url, exact }] }`, `credentials { username, password }`, `confirm_in_cipher`, `error { code: refused|too_many }`.

- [ ] **Step 1: Tests qui échouent** — `messages_roundtrip`, `oversized_length_is_refused_before_allocating`, `truncated_message_is_an_error`, `clean_end_is_none`, `unknown_type_or_field_is_refused`, `debug_never_shows_token_or_password`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS. **Step 5:** Commit `feat(browser): messages between the relay and Cipher`.

### Task 3: Navigateurs reliés

**Files:** Create `src-tauri/src/browser/links.rs`. Modify `src-tauri/src/session.rs` (`archive_vault` déplace aussi `browsers.json`).

**Interfaces — Produces:** `struct Links` (fichier `browsers.json`, écriture atomique) : `load(dir)`, `list() -> Vec<LinkedBrowser { id: Uuid, name, linked_at }>`, `begin(name, now) -> String` (code), `pending(now) -> Option<PendingLink { name, code }>`, `answer(accept: bool, now)`, `poll(now) -> LinkOutcome`, `check(token, …) -> Option<Uuid>`, `unlink(id)`, `allow_fill(id, now) -> bool`.

- [ ] **Step 1: Tests qui échouent** — `token_is_given_once_and_only_its_hash_is_stored`, `wrong_or_unlinked_token_is_refused` (comparaison `subtle`), `code_expires_after_two_minutes`, `a_second_request_does_not_replace_the_pending_one`, `eleventh_fill_in_a_minute_is_refused`, `damaged_file_means_no_browser_linked`, `browser_name_is_bounded_and_cleaned` (40 caractères, pas de contrôle).
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS. **Step 5:** Commit `feat(browser): link and unlink a browser`.

### Task 4: Réponses de Cipher

**Files:** Create `src-tauri/src/browser/service.rs`. Modify `src-tauri/src/session.rs`.

**Interfaces — Consumes:** Tasks 1 à 3, `commands::acquire`. **Produces:** `Service::handle(&self, Request, now: Instant) -> Response` ; `Session::accounts_for(&self, &Origin) -> Result<Vec<Account>, SessionError>` ; `Session::credentials_for(&mut self, Uuid, &Origin, Instant) -> Result<Fill, SessionError>` avec `enum Fill { Credentials { username, password: SecretText }, NeedsConfirmation }` ; `Session::set_entry_origin(&mut self, Uuid, &Origin, now: i64) -> Result<(), SessionError>` ; `trait Notifier { fn browser_request(&self); }`.

- [ ] **Step 1: Tests qui échouent**
  - `accounts_lists_exact_first_then_same_site`, `trash_and_notes_are_never_listed`, `accounts_never_contains_a_password` (cherche le mot de passe dans le JSON).
  - `fill_checks_the_site_again` (identifiant valable, autre page ⇒ `refused`), `same_site_fill_asks_in_cipher_and_sends_nothing`, `confirmed_site_replaces_only_the_address`.
  - `fill_after_lock_returns_locked`, `locked_answer_is_the_same_with_and_without_accounts`, `unlinked_token_gets_unlinked_even_when_unlocked`.
  - `listing_does_not_postpone_auto_lock`, `filling_postpones_auto_lock`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS. **Step 5:** Commit `feat(browser): accounts and passwords for a page`.

### Task 5: Canal local et relais

**Files:** Create `src-tauri/src/browser/channel.rs`, `src-tauri/src/bin/cipher-bridge.rs`, `src-tauri/tests/browser_bridge.rs`. Modify `src-tauri/Cargo.toml` (`default-run = "cipher"`, fonctions Win32 du canal), `src-tauri/src/lib.rs`.

**Interfaces — Produces:** `channel::serve(name, Arc<Service>) -> io::Result<ChannelGuard>` (l'arrêt ferme le canal) ; `channel::connect(name) -> io::Result<impl Read + Write>` ; `channel::name() -> String` (contient le SID ; différent en mode de test).

Le canal est créé avec une ACL limitée au SID de l'utilisateur, `PIPE_REJECT_REMOTE_CLIENTS` et `FILE_FLAG_FIRST_PIPE_INSTANCE`. Le relais vérifie que le propriétaire du canal est l'utilisateur avant d'écrire. Huit connexions au plus. Le relais traite lui-même `{"type":"open"}` : il lance `cipher.exe` de son propre dossier, l'instance unique affiche la fenêtre. Sans Cipher, il répond `state: closed`.

- [ ] **Step 1: Tests qui échouent** (avec un coffre temporaire) — `relay_forwards_a_request_and_its_answer`, `relay_answers_closed_without_cipher`, `relay_stops_when_the_browser_closes_its_input`, `channel_is_limited_to_the_user` (lit l'ACL), `a_channel_created_by_someone_else_first_is_an_error`, `garbage_closes_the_connection_and_the_next_one_works`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter ; relais en `windows_subsystem = "windows"` (pas de console qui clignote) ; `pnpm admin` et `pnpm tauri dev` construisent aussi le relais (`cargo build --bin cipher-bridge`). **Step 4:** PASS. **Step 5:** Commit `feat(browser): local channel and relay program`.

### Task 6: Option, registre et commandes

**Files:** Create `src-tauri/src/browser/registration.rs`. Modify `preferences.rs`, `dto.rs`, `commands.rs`, `lib.rs`, `build.rs`, `capabilities/default.json`, `src/capabilities.test.ts`, `src-tauri/installer/hooks.nsh`, `src/lib/api.ts`, `src/lib/client.ts`, `src/lib/demoClient.ts`.

**Interfaces — Produces:** préférence `browser_fill` (défaut `false`) ; `register(dir, bridge: &Path)` / `unregister()` ; commandes `set_browser_fill(enabled)`, `list_browsers()`, `unlink_browser(id)`, `pending_browser_request() -> Option<BrowserRequest>` (`link { name, code }` ou `site { title, from, to }`), `answer_browser_request(accept)`, `open_extension_folder()` ; événement `browser-request`, qui montre aussi la fenêtre.

- [ ] **Step 1: Tests qui échouent** — `register_writes_two_keys_and_two_manifests` et `unregister_removes_only_ours` (racine de registre de test), `manifests_allow_only_our_extension`, `enabled_option_is_registered_again_at_startup` (Cipher déplacé), `failed_registration_leaves_the_option_off`, `link_can_only_be_accepted_when_unlocked`, `lock_forgets_the_pending_site_change` ; front : `demo_browser_requests`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter ; `hooks.nsh` retire les deux clés à la désinstallation, sauf mise à jour. **Step 4:** PASS, `pnpm check`. **Step 5:** Commit `feat(browser): option, registration and commands`.

### Task 7: Écrans de Cipher

**Files:** Create `src/components/settings/BrowsersSection.tsx`, `src/components/vault/BrowserRequestDialog.tsx`, leurs tests. Modify `sections.ts`, `src/screens/Main.tsx`, `src/i18n/fr.json`, `src/a11y.test.tsx`, `src/lib/platform.ts` (section absente hors Windows).

- [ ] **Step 1: Tests qui échouent** — `browser_fill_is_off_by_default`, `turning_on_shows_how_to_install`, `linked_browsers_can_be_removed_after_confirmation`, `link_dialog_shows_the_code_and_the_browser`, `refuse_is_the_default_button`, `site_dialog_shows_both_addresses`, `request_waits_for_unlock`, `section_is_absent_outside_windows`, axe sur la section et les deux dialogues.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter avec les composants existants (`useDialogFocus`, `Section`). **Step 4:** PASS, `pnpm check`. **Step 5:** Commit `feat(browser): settings and requests in Cipher`.

**Arrêt : accord du propriétaire.**

## Étape 3 : extension Chromium

### Task 8: Base de l'extension

**Files:** Create `extension/` (`manifest.ts`, `vite.config.ts`, `src/background.ts`, `src/native.ts`, `src/popup/`, `src/fr.json`, tests). Modify `package.json` (`ext:build`, `ext:test`, ajoutés à `check`), `eslint.config.js`, `tsconfig.json`, `tauri.conf.json` (dossier livré dans les ressources), `scripts/check-release.mjs`.

**Interfaces — Produces:** `extension/dist/chromium/` ; `ask(request): Promise<Response>` (un port ouvert à la demande, fermé après 30 s sans usage) ; messages internes `accounts`, `fill { id }`, `open`.

- [ ] **Step 1: Tests qui échouent** — `permissions_are_exactly_these` (`nativeMessaging`, `storage`, `http://*/*`, `https://*/*`), `extension_id_matches_the_one_cipher_allows`, `linking_shows_the_code_and_keeps_the_token`, `popup_lists_accounts_of_the_active_tab`, `popup_offers_to_open_cipher_when_closed_or_locked`, `reconnects_after_the_relay_stops`, `messages_from_a_frame_are_ignored`, `built_extension_has_no_network_call`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter ; `key` publique fixe dans le manifeste, la clé privée n'est ni gardée ni commitée. **Step 4:** PASS. **Step 5:** Commit `feat(extension): link with Cipher and toolbar popup`.

### Task 9: Champs et remplissage

**Files:** Create `extension/src/content/fields.ts`, `extension/src/content/fill.ts`, tests.

**Interfaces — Produces:** `findLogin(from: Element): { username?: HTMLInputElement; password?: HTMLInputElement } | null` ; `fillLogin(login, credentials): void`.

- [ ] **Step 1: Tests qui échouent** — `finds_login_in_one_page_and_two_page_forms`, `finds_fields_without_a_form`, `no_menu_on_new_password_fields`, `search_and_newsletter_fields_are_ignored`, `hidden_or_tiny_fields_are_never_filled`, `password_only_goes_to_a_password_field`, `react_like_fields_keep_the_value` (accesseur natif, `input` et `change`), `form_is_never_submitted`, `fill_uses_the_origin_at_click_time`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS. **Step 5:** Commit `feat(extension): find and fill login fields`.

### Task 10: Menu dans la page

**Files:** Create `extension/src/content/menu.ts`, `extension/src/content/guard.ts`, `extension/src/content/index.ts`, tests.

**Interfaces — Produces:** `openMenu(anchor, items, onPick): Menu` (racine fermée, `popover="manual"`) ; `isTrustworthy(menu): boolean`.

`isTrustworthy` est vraie si : la page est visible ; opacité, filtre, transformation et `clip-path` de `html`, `body` et du menu sont neutres ; aucun autre élément n'est au premier plan (`:popover-open`, `:modal`, plein écran) ; `elementsFromPoint` rend le menu en premier sur ses quatre coins et son centre. Contrôle à l'ouverture, à chaque changement de style et au clic ; le clic n'est accepté que 300 ms après l'affichage.

- [ ] **Step 1: Tests qui échouent** — `scripted_clicks_do_nothing`, `transparent_page_closes_the_menu`, `covered_menu_closes`, `another_top_layer_element_closes_the_menu`, `click_too_soon_is_ignored`, `page_cannot_read_the_menu`, `menu_works_with_keyboard`, `escape_scroll_and_blur_close_it`, `locked_menu_offers_to_open_cipher`, `no_account_no_menu`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter ; styles posés sans balise `<style>`, que la CSP du site pourrait refuser. **Step 4:** PASS. **Step 5:** Commit `feat(extension): menu under the login field`.

### Task 11: Essai dans les vrais navigateurs

**Files:** Create `scripts/try-extension.mjs`, `extension/test-pages/` (une page, deux pages, React, inscription, cadre, transparente, couverte).

Le script lance chaque navigateur installé avec un profil temporaire et `--remote-debugging-pipe`, charge l'extension par `Extensions.loadUnpacked`, sert les pages sur `localhost` et utilise seulement le coffre du mode de test. Il ferme ce qu'il a lancé et retire les clés du mode de test.

- [ ] **Step 1:** Run, dans un terminal ordinaire (l'application Claude isole ses écritures du registre) : `node scripts/try-extension.mjs`. Expected: pour Chrome, Edge et Opera GX, `filled` sur les trois pages de connexion et `refused` sur les quatre autres.
- [ ] **Step 2:** Corriger, test d'abord. **Step 3:** Commit `test(extension): real browsers`.

**Arrêt : essai à la main par le propriétaire** (Chrome, Edge, Opera GX ; Brave et Opera une fois installés).

## Étape 4 : Firefox

### Task 12: Paquet Firefox

**Files:** Modify `extension/manifest.ts`, `extension/vite.config.ts`, `src-tauri/src/browser/registration.rs`, tests.

**Interfaces — Produces:** `extension/dist/firefox/` ; identifiant `cipher@macmaga` ; déclaration `data_collection_permissions` conforme aux règles de Mozilla relues à ce moment-là ; demande d'accès aux sites dans la fenêtre de l'extension, car Firefox peut ne pas l'accorder d'office.

- [ ] **Step 1: Tests qui échouent** — `firefox_manifest_has_id_and_data_declaration`, `popup_asks_for_site_access_when_missing`, `firefox_manifest_uses_allowed_extensions`.
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS ; chargement temporaire dans Firefox, mêmes pages de test. **Step 5:** Commit `feat(extension): Firefox`.

**Arrêt : essai du propriétaire, puis son compte Mozilla pour la signature.**

## Étape 5 : audit et version

### Task 13: Finitions, audit, 0.2.0

**Files:** Modify `docs/SECURITY.md`, `README.md`, `CHANGELOG.md`, `CLAUDE.md`, `THIRD-PARTY-LICENSES.txt`, `.github/workflows/release.yml`, `.github/workflows/ci.yml`, les trois numéros de version.

- [ ] **Step 1:** `release.yml` : `cipher-bridge.exe` et `extension/` sont dans l'installateur, et le relais installé répond `closed` ; `check-release.mjs` lit aussi le relais et l'extension.
- [ ] **Step 2:** `SECURITY.md` : fonctionnement et limites de la spec ; `CLAUDE.md` : architecture, « un mot de passe est demandé sur afficher, copier **ou remplir** », règles du canal.
- [ ] **Step 3:** `/security-review`, essai des pages piégées, recherche de secrets dans les journaux et dans la mémoire du relais après un remplissage.
- [ ] **Step 4:** `pnpm check`, essai des installateurs. Expected: tout vert.
- [ ] **Step 5:** Commit. Fusion, tag et publication : un accord du propriétaire pour chacun.
