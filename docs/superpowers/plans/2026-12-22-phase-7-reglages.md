# Cipher, phase 7 — Réglages, thèmes, raccourcis, i18n : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Suivis de la phase 6 (activité du générateur, avertissement d'adresse avec identifiant), panneau Réglages (Général, Sécurité, Apparence, Coffre, Raccourcis, À propos), thème / accent / fond / style de fenêtre, bouton rouge et réduction configurables, raccourcis clavier, module i18n.

**Architecture:** Rust : `preferences.rs` étendu + commandes `get_preferences` / `update_preferences` (validation, écriture atomique, application à chaud du délai de verrouillage), `app_info`, `open_vault_folder`, `open_source_page`, `close_main_window` (quitter ou masquer dans la zone de notification). Front : `src/i18n` (`t` typé), `src/lib/theme.ts` (attributs `data-theme` / `data-accent` / `data-background` sur `<html>`), `tokens.css` réorganisé par attributs, `SettingsPanel` dans `src/components/settings/`, `src/lib/shortcuts.ts` + hook global.

**Tech Stack:** Rust (Tauri 2, fonctionnalité `tray-icon`, `tauri-plugin-opener`, `url`) ; React 19, TypeScript, CSS Modules, Motion, `lucide-react`, zxcvbn (existant), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-22-phase-7-reglages-design.md` (+ `PROMPT_gestionnaire_mdp.md` §3.1, §5.2, §5.4–5.6 ; `docs/superpowers/specs/2026-12-21-cipher-design.md`).

## Global Constraints

- Préférences (nom JSON camelCase côté front / snake_case dans le fichier, défaut, bornes) : `theme` `"system"|"light"|"dark"` (défaut `system`) ; `accent` `"blue"|"graphite"|"green"|"orange"|"red"|"pink"|"teal"` (défaut `blue`) ; `background` `"default"|"mist"|"slate"|"sand"|"forest"|"dawn"` (défaut `default`) ; `windowStyle` (existant) ; `closeBehavior` `"quit"|"hide"` (défaut `quit`) ; `lockOnMinimize` booléen (défaut `false`) ; `autoLockMinutes` (existant, choix proposés 1, 2, 5, 10, 15, 30, 60 ; défaut 5) ; `clipboardClearSeconds` (existant, choix proposés 10, 30, 60, 120 ; défaut 30). Valeur inconnue ou hors bornes dans le fichier ⇒ défaut, jamais d'erreur au démarrage ; valeur invalide envoyée par le front ⇒ `invalid_input`.
- Bleu d'accent par défaut : `#007AFF` (clair) / `#0A84FF` (sombre). Chaque accent a une valeur claire, une valeur sombre et une couleur de texte dessus ; chaque fond a ses valeurs claires et sombres ; **contraste texte ≥ 4,5:1** (texte principal et secondaire sur fond/barre latérale/cartes ; texte sur accent) vérifié par un test sur les valeurs réelles de `tokens.css`. Aucune teinte violette (teinte HSL entre 250° et 320° interdite pour fonds et accents).
- Fonds et accents en CSS pur (couleurs / dégradés doux), aucune image, aucune ressource distante.
- Thème appliqué par `data-theme` sur `<html>` (`system` ⇒ suit `prefers-color-scheme`), préférences lues **avant** le premier rendu React (pas d'éclair).
- Tout réglage modifié est enregistré par `update_preferences` puis appliqué ; en cas d'échec d'enregistrement, l'interface revient à l'ancienne valeur et affiche l'erreur.
- Bouton rouge : `quit` ⇒ verrouille, vide le presse-papiers (si c'est le nôtre), quitte ; `hide` ⇒ verrouille, vide le presse-papiers, masque la fenêtre, icône de zone de notification (menu « Afficher Cipher », « Verrouiller », « Quitter ») ; un second lancement réaffiche la fenêtre (existant).
- Raccourcis (Cmd sur macOS, Ctrl ailleurs, affichés selon l'OS) : `N` nouvelle entrée, `F` recherche, `L` verrouiller, `C` copier le mot de passe de l'entrée sélectionnée **seulement** si le focus est dans la liste ou le détail et qu'aucun texte n'est sélectionné (sinon copie native), `B` copier l'utilisateur, `G` générateur, `,` réglages ; `Suppr` mettre à la corbeille (focus liste/détail) ; `Échap` fermer la feuille/le panneau du dessus ; flèches haut/bas dans la liste (existant). Aucun raccourci (sauf Échap) quand le focus est dans un champ texte ; aucun quand le coffre n'est pas déverrouillé.
- i18n : toutes les chaînes de l'interface passent par `src/i18n` ; plus aucun `import … from "…/i18n/fr.json"` hors du module ; `fr.json` reste la source.
- Ouvertures (dossier du coffre, page GitHub `https://github.com/macmaga/cipher`) faites par Rust avec des valeurs fixées en Rust ; aucune permission `opener:*` pour le JS. Ajouter une commande = `commands.rs` + `generate_handler!` + `build.rs` + `capabilities/default.json`.
- Les écrans passent par l'`ApiClient` ; le client démo implémente les nouvelles méthodes (préférences en mémoire) et reste absent de `dist/`.
- Changement du mot de passe maître : score zxcvbn ≥ 3, confirmation identique, champs vidés après envoi et à la fermeture ; erreurs : `message` d'un `ApiError`, sinon message générique.
- UI : tokens et primitives existants, textes en français, animations `transform`/`opacity`, boutons-icônes avec `aria-label`, focus visible, fenêtre 760×480 utilisable ; le panneau Réglages se ferme au verrouillage.
- `pnpm check` vert avant chaque commit ; TDD (test d'abord, le voir échouer) ; commits conventionnels terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **`Ctrl+C` avec du texte sélectionné** (dans le détail ou un champ) : copie native, le mot de passe n'est pas copié → test `ctrl_c_with_selection_copies_natively` (Task 8).
2. **Raccourci pendant la saisie** (`Ctrl+N`, `Suppr`, `Ctrl+L` dans la recherche ou un champ de la feuille) : rien ne se déclenche sauf Échap → test `shortcuts_ignored_in_text_fields` (Task 8).
3. **Fichier de préférences abîmé ou ancien** (JSON invalide, valeurs inconnues, champs absents) : démarrage normal avec les défauts → test `corrupt_or_old_preferences_fall_back_to_defaults` (Task 2).
4. **Verrouillage avec les Réglages ouverts pendant un changement de mot de passe maître** : panneau fermé, champs effacés → test `lock_closes_settings_and_clears_password_fields` (Task 7).
5. **Thème sombre choisi alors que le système est clair** (et l'inverse), accent et fond combinés : couleurs du thème choisi, contraste respecté → tests `theme_attribute_overrides_system`, `all_accent_background_combinations_meet_contrast` (Task 5).

---

### Task 1: Suivis de la phase 6

**Files:** Modify `src-tauri/src/commands.rs` (activité de `generate_password` / `copy_generated`, aide `url_has_credentials`), `src/lib/url.ts` (Create : `isHttpUrl`, `hasCredentials` — remplace les copies de `DetailPane` et `demoClient`), `src/components/layout/DetailPane.tsx`, `src/components/vault/EntrySheet.tsx`, `src/lib/demoClient.ts`, `src/i18n/fr.json` ; tests.

**Interfaces — Produces:** `generate_password` et `copy_generated` deviennent `async` et passent par `call(…, Activity::Touch, …)` (aucune erreur quand le coffre est verrouillé : la génération et la copie fonctionnent, seule l'activité n'est pas comptée) ; `fn url_has_credentials(url: &url::Url) -> bool` ; `isHttpUrl(raw: string): boolean`, `hasCredentials(raw: string): boolean`.

- [ ] **Step 1: Tests qui échouent** — Rust : `generate_password_touches_activity`, `copy_generated_touches_activity` (horloge de session : `last_activity` avancée), `url_has_credentials_detects_user_and_password` ; front : `detail_warns_on_url_with_credentials`, `open_url_with_credentials_asks_confirmation` (annuler ⇒ pas d'appel `openEntryUrl` ; confirmer ⇒ appel), `entry_sheet_warns_on_url_with_credentials` (l'enregistrement reste possible), `url_helpers` (`isHttpUrl`, `hasCredentials` : `https://u:p@a.b` vrai, `https://a.b` faux, `javascript:` faux).
- [ ] **Step 2:** `cargo test` + `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat: generator resets auto-lock, warn on URL with credentials`.

### Task 2: Préférences et commandes Rust

**Files:** Modify `src-tauri/src/preferences.rs`, `src-tauri/src/session.rs` (`set_auto_lock_after`), `src-tauri/src/dto.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src/lib/api.ts`, `src/lib/client.ts`, `src/lib/demoClient.ts`.

**Interfaces — Produces:**
- Rust : enums `Theme`, `Accent`, `Background`, `CloseBehavior` (serde snake_case / lowercase selon les valeurs des Global Constraints, désérialisation tolérante ⇒ défaut) ; `Preferences` gagne `theme`, `accent`, `background`, `close_behavior`, `lock_on_minimize` ; `PreferencesDto` (camelCase, valeurs effectives) ; `PreferencesPatch` (tous champs optionnels).
- Commandes : `get_preferences() -> PreferencesDto` ; `update_preferences(patch: PreferencesPatch) -> Result<PreferencesDto, SessionError>` (valide, écrit atomiquement, applique `auto_lock_minutes` à la session en cours via `Session::set_auto_lock_after`, renvoie l'état effectif ; `window_style` continue d'utiliser le mécanisme « redémarrer pour appliquer ») ; `app_info() -> AppInfoDto { name, version }` ; `open_vault_folder() -> Result<(), SessionError>` (dossier de données, `reveal_item_in_dir` ou ouverture du dossier) ; `vault_location() -> Result<String, SessionError>` ; `open_source_page() -> Result<(), SessionError>` (URL fixe `https://github.com/macmaga/cipher`).
- Front : fonctions `api.ts` correspondantes ; `ApiClient` étendu (`getPreferences`, `updatePreferences`, `appInfo`, `vaultLocation`, `openVaultFolder`, `openSourcePage`) ; client démo avec préférences en mémoire.

- [ ] **Step 1: Tests qui échouent** — Rust : `preferences_defaults`, `corrupt_or_old_preferences_fall_back_to_defaults` (JSON invalide, `theme: "neon"`, champs absents, fichier de la phase 6), `update_preferences_validates_and_persists` (minutes hors choix ⇒ `invalid_input` ; écriture atomique relue), `update_auto_lock_applies_to_session`, `open_source_page_url_is_fixed` ; front : `demo_preferences_roundtrip`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter ; enregistrer les commandes aux 4 endroits.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(settings): extend preferences and add settings commands`.

### Task 3: Bouton rouge, zone de notification, verrouillage à la réduction

**Files:** Modify `Cargo.toml` (fonctionnalité `tray-icon` de `tauri`), `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/window.rs` ou Create `src-tauri/src/tray.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src/lib/api.ts`, `src/components/window/WindowFrame.tsx` (fermeture et réduction), tests.

**Interfaces — Consumes:** préférences de la Task 2. **Produces:** commande `close_main_window()` : verrouille, vide le presse-papiers si c'est le nôtre, puis quitte (`quit`) ou masque la fenêtre et s'assure que l'icône de zone de notification existe (`hide`) ; menu de l'icône : « Afficher Cipher » (montre, désminimise, focus), « Verrouiller », « Quitter » ; clic sur l'icône = afficher. Réduction : si `lockOnMinimize`, le front appelle `lockVault` avant de réduire (l'animation de réduction existante est conservée).

- [ ] **Step 1: Tests qui échouent** — Rust (logique pure séparée de Tauri) : `close_action_for_preferences` (`quit` ⇒ Quit, `hide` ⇒ Hide), `close_always_locks_and_clears_clipboard` (faux presse-papiers + session) ; front : `close_button_calls_close_main_window`, `minimize_locks_when_option_on`, `minimize_does_not_lock_by_default`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter ; l'icône réutilise l'icône de l'app ; textes du menu en français.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(window): configurable close button, tray icon, lock on minimize`.

### Task 4: Module i18n

**Files:** Create `src/i18n/index.ts` (+ test) ; Modify tous les fichiers qui importent `fr.json` (19 environ), `CLAUDE.md` (section Conventions : comment ajouter une langue).

**Interfaces — Produces:** `type Messages = typeof fr` ; `t: Messages` (objet typé de la langue courante, lecture `t.list.search`) ou `useT()` ; `LOCALES = ["fr"] as const` ; `setLocale(locale)` ; `format(template, values)` pour les gabarits à variables (ex. `{seconds}`). Aucun changement visible.

- [ ] **Step 1: Tests qui échouent** — `i18n_returns_french_strings`, `format_replaces_placeholders`, `no_direct_fr_json_imports_outside_i18n` (test qui parcourt `src/**/*.ts(x)` et échoue si un fichier hors `src/i18n` importe `fr.json`).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter et migrer les imports (mécanique, aucun texte modifié).
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `refactor(i18n): route all strings through the i18n module`.

### Task 5: Moteur de thème (thème, accent, fond)

**Files:** Modify `src/styles/tokens.css`, `src/components/window/WindowFrame.module.css` (si `prefers-color-scheme` y est utilisé), `src/main.tsx` (préférences lues avant le rendu), ; Create `src/lib/theme.ts` (+ test), `src/styles/palette.test.ts` (contraste).

**Interfaces — Consumes:** `getPreferences` (Task 2). **Produces:** `applyAppearance({ theme, accent, background }, root = document.documentElement)` (pose `data-theme`, `data-accent`, `data-background`) ; `ACCENTS`, `BACKGROUNDS` (listes ordonnées avec libellés i18n) ; `useAppearance()` ou état dans un contexte `PreferencesProvider` exposant `preferences` et `update(patch)` (enregistre via le client puis applique ; revient en arrière en cas d'échec).

- [ ] **Step 1: Tests qui échouent** — `theme_attribute_overrides_system` (`data-theme="dark"` ⇒ variables sombres même si le système est clair), `apply_appearance_sets_attributes`, `all_accent_background_combinations_meet_contrast` (lit `tokens.css`, calcule les contrastes de toutes les combinaisons accent × fond × clair/sombre), `no_purple_hues`, `update_reverts_on_failure`, `preferences_applied_before_first_render`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(theme): theme, accent and background engine`.

### Task 6: Panneau Réglages — structure, Général, Coffre, À propos

**Files:** Create `src/components/settings/SettingsPanel.tsx` + `.module.css`, `src/components/settings/GeneralSection.tsx`, `VaultSection.tsx`, `AboutSection.tsx` (+ CSS, tests) ; Modify `src/components/layout/Sidebar.tsx` (bouton « Réglages » au-dessus de « Verrouiller », icône `Settings`), `src/screens/Main.tsx` (ouverture, fermeture au verrouillage), `src/i18n/fr.json`.

**Interfaces — Produces:** `SettingsPanel({ open, onClose, initialSection? })` : panneau plein cadre dans la fenêtre, liste des sections à gauche (Général, Sécurité, Apparence, Coffre, Raccourcis, À propos — Sécurité, Apparence et Raccourcis sont des emplacements vides jusqu'aux Tasks 7–8), contenu à droite qui défile, « Terminé » et Échap ferment, focus piégé, `role="dialog"`. Général : « Fermer la fenêtre » (Quitter / Masquer dans la zone de notification), « Verrouiller à la réduction », délai de verrouillage automatique (choix des Global Constraints), délai d'effacement du presse-papiers (choix). Coffre : chemin + « Ouvrir le dossier ». À propos : nom, version, licence MIT, « Code source sur GitHub ».

- [ ] **Step 1: Tests qui échouent** — `settings_button_opens_panel`, `escape_and_done_close_panel`, `general_changes_are_saved` (chaque contrôle appelle `updatePreferences` avec le bon champ), `save_failure_reverts_and_shows_error`, `vault_section_shows_path_and_opens_folder`, `about_shows_version_and_opens_source_page`, `settings_closed_on_lock`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(settings): settings panel with general, vault and about`.

### Task 7: Apparence et Sécurité

**Files:** Create `src/components/settings/AppearanceSection.tsx`, `SecuritySection.tsx` (+ CSS, tests) ; Modify `SettingsPanel.tsx`, `src/App.tsx` et `src/lib/windowStyle.ts` (retirer le raccourci temporaire `Ctrl+Alt+Maj+W` et ses tests, garder le bandeau « Redémarrer pour appliquer »), `src/i18n/fr.json`.

**Interfaces — Consumes:** `PreferencesProvider`/`update` (Task 5), `changeMasterPassword` (à ajouter à l'`ApiClient` s'il n'y est pas, réel + démo), `StrengthMeter`/`passwordScore`. **Produces:** Apparence : thème (contrôle segmenté Système / Clair / Sombre), style de fenêtre (Transparent / Opaque, bandeau de redémarrage si nécessaire ; Linux : option désactivée avec explication), fond (vignettes cliquables avec nom, aperçu de la teinte), couleur d'accent (pastilles rondes avec nom accessible) ; changements appliqués immédiatement. Sécurité : changer le mot de passe maître (actuel, nouveau, confirmation, jauge, score ≥ 3, bouton occupé pendant Argon2, message de succès, champs vidés après envoi et à la fermeture).

- [ ] **Step 1: Tests qui échouent** — `appearance_theme_applies_and_saves`, `accent_and_background_apply_and_save`, `window_style_change_shows_restart_banner`, `temporary_window_style_shortcut_removed`, `change_password_requires_strength_and_match`, `change_password_success_clears_fields`, `change_password_wrong_current_shows_error_and_clears`, `change_password_submits_once_while_pending`, `lock_closes_settings_and_clears_password_fields`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(settings): appearance and security sections`.

### Task 8: Raccourcis clavier et documentation

**Files:** Create `src/lib/shortcuts.ts` (+ test), `src/components/settings/ShortcutsSection.tsx` (+ test) ; Modify `src/screens/Main.tsx` (hook global), `src/components/layout/ItemList.tsx` / `DetailPane.tsx` (exposer focus de la recherche, copie, corbeille), `SettingsPanel.tsx`, `src/i18n/fr.json`, `CLAUDE.md` (préférences, commandes, raccourcis, i18n), `README.md` (fonctionnalités : réglages, thèmes, raccourcis).

**Interfaces — Produces:** `matchShortcut(e: KeyboardEvent, platform): ShortcutId | null` ; `shortcutLabel(id, platform): string` (ex. « ⌘N » sur macOS, « Ctrl+N » ailleurs) ; `useGlobalShortcuts(handlers)` ; section Raccourcis = liste lisible de tous les raccourcis.

- [ ] **Step 1: Tests qui échouent** — `match_shortcut_per_platform`, `shortcut_labels_per_platform`, `shortcuts_ignored_in_text_fields`, `ctrl_c_copies_password_when_list_focused_without_selection`, `ctrl_c_with_selection_copies_natively`, `ctrl_b_copies_username`, `ctrl_n_opens_new_entry_sheet`, `ctrl_f_focuses_search`, `ctrl_l_locks`, `ctrl_g_opens_generator`, `ctrl_comma_opens_settings`, `delete_moves_selection_to_trash`, `shortcuts_disabled_when_locked`, `shortcuts_section_lists_all`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implémenter ; mettre à jour CLAUDE.md et README.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0 ; `pnpm build` puis `grep -rl "(exemple)" dist/` ⇒ rien.
- [ ] **Step 5:** Commit `feat(shortcuts): global keyboard shortcuts and docs`.
