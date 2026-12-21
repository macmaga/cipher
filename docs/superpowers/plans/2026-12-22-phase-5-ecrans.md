# Phase 5 — Écrans : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Les écrans de Cipher (onboarding, verrouillage, restauration, interface 3 colonnes, feuilles de saisie, corbeille), au rendu macOS de la spec, branchés sur Rust par un `ApiClient` injecté, avec un mode démo de développement.

**Architecture:** `src/lib/client.ts` définit `ApiClient` (réel = fonctions d'`api.ts`, démo = faux coffre en mémoire) fourni par `ClientProvider`. `src/store/` tient l'état (statut, entrées, sélection, filtre, recherche, tri) dans un contexte + réducteur, et écoute `vault-locked`. `src/lib/entries.ts` = fonctions pures (filtrer, chercher, trier, compter). `src/components/ui/` = primitives ; `src/screens/` = Onboarding, Lock, Restore, Main ; `src/components/layout/` = Sidebar, ItemList, DetailPane ; `src/components/vault/` = EntrySheet, PasswordField, StrengthMeter.

**Tech Stack:** React 19, TypeScript, CSS Modules + `tokens.css`, Motion, `lucide-react`, `@fontsource/inter`, `@zxcvbn-ts/core` + `@zxcvbn-ts/language-common` + `@zxcvbn-ts/language-fr`, Vitest + Testing Library + user-event.

**Spec:** `docs/superpowers/specs/2026-12-22-phase-5-ecrans-design.md` (+ `PROMPT_gestionnaire_mdp.md` §3.1, §5.3–5.5 ; `docs/superpowers/specs/2026-12-21-cipher-design.md`).

## Global Constraints

- Valeurs de la spec §5.5 au pixel : corps **13 px**, titres de section **11 px** majuscules gris, titre de détail **22 px** semi-gras ; accent `#007AFF` (clair) / `#0A84FF` (sombre) ; clair : fond `#F5F5F7`, cartes `#FFFFFF`, texte `#1D1D1F`, secondaire `#86868B`, séparateurs `rgba(0,0,0,0.1)` ; sombre : fond `#1E1E1E`, cartes `#2C2C2E`, texte `#F5F5F7`, secondaire `#98989D`, séparateurs `rgba(255,255,255,0.1)` ; rayons **6 px** (boutons, champs), **10 px** (cartes), **12 px** (modales) ; anneau de focus `0 0 0 3px rgba(0,122,255,0.35)` ; barres de défilement fines. Thème = `prefers-color-scheme` (choix manuel en phase 7). Toutes les couleurs passent par des variables de `tokens.css`.
- Mise en page §5.4 : barre latérale **220 px**, liste **300 px**, détail = reste ; fenêtre minimale 760×480 doit rester utilisable (la liste peut se réduire, rien ne déborde).
- Animations §5.3 : uniquement `transform`/`opacity` (+ `filter: blur` pour le verrouillage) ; verrouillage = flou 0 → 20 px + écran en fondu **250 ms** ; mauvais mot de passe = tremblement horizontal **3 oscillations, 400 ms** ; listes en cascade **20 ms** ; feuilles glissant du haut avec fond assombri ; `prefers-reduced-motion` ⇒ simple fondu.
- Aucun appel réseau, aucune ressource distante : pastilles d'initiale générées, police embarquée.
- Les écrans n'appellent Rust que via l'`ApiClient` du contexte (jamais `invoke`, jamais `api.ts` directement hors `client.ts`).
- Mot de passe d'une entrée : demandé à `revealPassword` seulement sur clic « afficher » ; gardé en état local du composant, effacé au masquage, au changement de sélection, à la fermeture du détail et au verrouillage ; jamais loggé, jamais dans le store global.
- Champs de mot de passe : `type="password"`, `autoComplete="off"` (création : `"new-password"`), `spellCheck={false}`, `autoCapitalize="off"`. Les valeurs saisies du mot de passe maître sont vidées après envoi (succès ou échec).
- Onboarding : score zxcvbn **≥ 3** exigé, confirmation identique, case « J'ai compris » cochée ; texte exact : « Si vous oubliez ce mot de passe, vos données sont perdues. Personne ne peut le récupérer. » ; minimum Rust 8 caractères respecté de toute façon.
- Erreurs : afficher `message` d'un `ApiError` ; toute autre rejection ⇒ message générique « Une erreur inattendue est survenue » ; `too_many_attempts` ⇒ compte à rebours depuis `retryAfterMs`, bouton désactivé jusqu'à zéro.
- Un envoi en cours désactive son bouton (pas de double envoi pendant Argon2).
- Au `vault-locked` (ou après `lockVault`) : tout état déverrouillé (entrées, sélection, recherche, feuille ouverte, mot de passe affiché) est effacé, l'écran de verrouillage s'affiche.
- Textes en français dans `src/i18n/fr.json` ; code en anglais. Accessibilité : rôles et `aria-label` sur les boutons-icônes, navigation clavier, focus visible.
- Mode démo : uniquement si `!isTauri() && import.meta.env.DEV` ; données manifestement fictives ; aucune trace dans `dist/` (vérifier par `grep`).
- `pnpm check` vert à la fin de chaque tâche ; commits conventionnels terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Verrouillage automatique pendant qu'une feuille de modification est ouverte** : la feuille se ferme, son contenu est effacé, l'écran de verrouillage s'affiche → test `vault_locked_event_clears_open_sheet_and_revealed_password` (Task 8).
2. **Double clic / Entrée répétée pendant le déverrouillage** (Argon2 ~1 s) : un seul appel → test `unlock_submits_once_while_pending` (Task 4).
3. **Titres très longs, emoji, coffre vide, recherche sans résultat** : pas de débordement, états vides explicites → tests `empty_vault_shows_empty_state`, `search_without_match_shows_no_results`, `long_title_is_truncated` (Task 5).
4. **Mot de passe affiché puis changement d'entrée** : le mot de passe de l'entrée précédente n'apparaît jamais sur la nouvelle → test `revealed_password_is_cleared_on_selection_change` (Task 6).
5. **Erreur non `ApiError`** (rejet en chaîne simple de Tauri) : message générique, pas de plantage → test `non_api_error_shows_generic_message` (Task 2).

---

### Task 1: Fondations visuelles et primitives

**Files:** Modify `package.json` (deps : `lucide-react`, `@fontsource/inter`, `@zxcvbn-ts/core`, `@zxcvbn-ts/language-common`, `@zxcvbn-ts/language-fr`), `src/styles/tokens.css`, `src/styles/global.css`, `src/main.tsx` (import de la police) ; Create `src/components/ui/{Button,TextField,Sheet,Card,ConfirmDialog,EmptyState}.tsx` + `.module.css` + tests.

**Interfaces — Produces:**
- Variables CSS (clair et sombre) : `--bg`, `--card`, `--text`, `--text-secondary`, `--separator`, `--accent`, `--accent-contrast`, `--danger`, `--sidebar-bg`, `--selection`, `--radius-control` (6px), `--radius-card` (10px), `--radius-modal` (12px), `--font-body` (13px), `--font-section` (11px), `--font-title` (22px), `--font-stack`. Les variables existantes de la phase 2 restent.
- `Button({ variant: "primary" | "secondary" | "danger" | "plain", ...buttonProps })`.
- `TextField({ label, error?, ...inputProps })` (label lié par `htmlFor`, `aria-invalid` si erreur).
- `Sheet({ open, title, onClose, children })` : glisse du haut, fond assombri, Échap ferme, focus piégé dans la feuille, `role="dialog"` `aria-modal`.
- `Card` + `CardRow({ label, children })` (libellé gris à gauche, valeur à droite).
- `ConfirmDialog({ open, title, message, confirmLabel, danger?, onConfirm, onCancel })`.
- `EmptyState({ icon, title, hint? })`.

- [ ] **Step 1: Tests qui échouent** — `button_variants_render`, `textfield_links_label_and_error`, `sheet_closes_on_escape`, `sheet_traps_focus`, `sheet_hidden_when_closed`, `confirm_dialog_calls_handlers`, `card_row_shows_label_and_value`.
- [ ] **Step 2:** `pnpm test` → FAIL (modules absents).
- [ ] **Step 3:** Installer les dépendances (`pnpm add …`), implémenter tokens + primitives.
- [ ] **Step 4:** `pnpm test` → PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(ui): add design tokens and base components`.

### Task 2: Client, état et fonctions pures

**Files:** Create `src/lib/client.ts`, `src/lib/demoClient.ts`, `src/lib/ClientContext.tsx`, `src/lib/entries.ts`, `src/lib/errors.ts`, `src/store/VaultStore.tsx` + tests.

**Interfaces — Produces:**
- `interface ApiClient` = mêmes signatures que les fonctions d'`api.ts` pour : `vaultStatus, createVault, unlockVault, lockVault, restoreBackup, reportActivity, listEntries, getEntry, revealPassword, createEntry, updateEntry, duplicateEntry, trashEntry, restoreEntry, deleteEntry, emptyTrash, onVaultLocked`. `realClient: ApiClient` (délègue à `api.ts`).
- `createDemoClient(options?: { password?: string; delayMs?: number }): ApiClient` : coffre en mémoire, statut initial `no_vault`, reproduit les règles Rust (8 caractères, `wrong_password`, `too_many_attempts` avec la même suite 1,2,4…30 s, `locked`, `not_found`, `invalid_input`, corbeille, historique des mots de passe limité à 5) ; `seedDemoEntries()` = ~8 entrées fictives (« Exemple — Banque », etc.).
- `ClientProvider({ client, children })`, `useClient()`.
- `entries.ts` : `type Filter = { kind: "all" | "favorites" | "logins" | "notes" | "trash" } | { kind: "tag"; tag: string }` ; `filterEntries(list, filter)` (hors corbeille sauf filtre `trash`), `searchEntries(list, query)` (titre, url, utilisateur, insensible à la casse et aux accents ; les notes ne sont pas dans le résumé et ne sont donc pas cherchées — limite assumée), `sortEntries(list, "name" | "updated")`, `countByFilter(list) -> Record<...>` et `allTags(list) -> string[]` (triés).
- `errors.ts` : `errorMessage(e: unknown): string` (ApiError ⇒ `message`, sinon « Une erreur inattendue est survenue ») ; `retryAfter(e: unknown): number | null`.
- `VaultStore` : `VaultProvider`, `useVault()` → `{ status, entries, selectedId, filter, query, sort, refreshStatus(), refreshEntries(), select(id), setFilter, setQuery, setSort, lock(), handleLocked() }` ; s'abonne à `client.onVaultLocked` et appelle `handleLocked` (efface entrées, sélection, recherche ; statut `locked`).

- [ ] **Step 1: Tests qui échouent** — `entries.test.ts` : `filter_excludes_trash_except_trash_filter`, `search_ignores_case_and_accents`, `sort_by_name_and_updated`, `counts_per_category_and_tags`; `errors.test.ts` : `non_api_error_shows_generic_message`, `retry_after_reads_ms`; `demoClient.test.ts` : `demo_enforces_min_length`, `demo_wrong_password_then_throttle`, `demo_crud_and_trash`, `demo_history_limited_to_five`; `VaultStore.test.tsx` : `locked_event_clears_state`, `refresh_entries_after_unlock`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(store): add api client, demo client and vault store`.

### Task 3: Onboarding et restauration

**Files:** Create `src/screens/Onboarding.tsx`, `src/screens/Restore.tsx`, `src/components/vault/StrengthMeter.tsx`, `src/lib/strength.ts` (+ CSS, tests).

**Interfaces — Produces:**
- `strength.ts` : `passwordScore(password: string): 0 | 1 | 2 | 3 | 4` (zxcvbn-ts avec dictionnaires commun + français, options chargées une seule fois).
- `StrengthMeter({ score })` : 4 segments, libellé (« Très faible », « Faible », « Moyen », « Bon », « Excellent »), `role="meter"` avec `aria-valuenow`.
- `Onboarding({ onCreated })` : écran de bienvenue (icône, titre « Bienvenue dans Cipher »), champs mot de passe + confirmation, jauge, avertissement exact, case « J'ai compris » ; bouton « Créer le coffre » activé seulement si score ≥ 3, confirmation identique et case cochée ; appelle `client.createVault`, puis `onCreated()`.
- `Restore({ onRestored })` : explique qu'une sauvegarde a été trouvée, bouton « Restaurer la sauvegarde » ⇒ `client.restoreBackup()` puis `onRestored()`.

- [ ] **Step 1: Tests qui échouent** — `weak_password_scores_below_three` (« password123 »), `strong_passphrase_scores_at_least_three`, `create_button_disabled_until_all_conditions`, `mismatch_shows_error`, `creates_vault_and_calls_on_created`, `create_error_is_shown_and_fields_cleared`, `restore_calls_client`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(screens): add onboarding and restore screens`.

### Task 4: Écran de verrouillage

**Files:** Create `src/screens/Lock.tsx` (+ CSS, test), `src/components/vault/Shake.tsx` (ou animation Motion locale).

**Interfaces — Produces:** `Lock({ onUnlocked })` : icône de l'app, champ mot de passe autofocus, bouton « Déverrouiller », Entrée valide ; pendant l'envoi bouton désactivé ; `wrong_password` ⇒ tremblement + message + champ vidé ; `too_many_attempts` ⇒ « Réessayez dans N s » décompté chaque seconde, bouton désactivé jusqu'à 0 ; succès ⇒ `onUnlocked()`.

- [ ] **Step 1: Tests qui échouent** (faux temps) — `unlock_success_calls_on_unlocked`, `unlock_submits_once_while_pending`, `wrong_password_shakes_and_clears`, `throttle_shows_countdown_and_disables`, `enter_submits`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(screens): add lock screen with shake and countdown`.

### Task 5: Barre latérale et liste

**Files:** Create `src/components/layout/{Sidebar,ItemList,Avatar}.tsx` (+ CSS, tests), `src/lib/avatar.ts`.

**Interfaces — Produces:**
- `avatar.ts` : `initialOf(title)` (première lettre visible en majuscule, emoji gérés, « ? » si vide) et `colorOf(title)` (index déterministe dans une palette sobre de 8 teintes définies dans `tokens.css`).
- `Sidebar` (lit `useVault`) : sections Tous les éléments, Favoris, Identifiants, Notes sécurisées, Étiquettes (liste), Corbeille, avec compteurs gris ; bouton Verrouiller en bas (Réglages en phase 7 : absent) ; élément actif en surbrillance.
- `ItemList` : champ de recherche arrondi (loupe), sélecteur de tri (Nom / Date de modification), bouton `+` (ouvre la feuille de création via callback `onCreate`), éléments avec `Avatar`, titre gras tronqué, utilisateur gris ; sélection accent arrondie ; flèches haut/bas changent la sélection ; apparition en cascade 20 ms ; états vides (« Aucun élément », « Aucun résultat », « La corbeille est vide »).

- [ ] **Step 1: Tests qui échouent** — `initial_and_color_are_deterministic`, `initial_handles_emoji_and_empty`, `sidebar_shows_counts_and_tags`, `sidebar_click_sets_filter`, `list_filters_by_search`, `search_without_match_shows_no_results`, `empty_vault_shows_empty_state`, `arrow_keys_move_selection`, `long_title_is_truncated` (classe/attribut de troncature + `title` pour l'infobulle), `sort_toggle_reorders`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(layout): add sidebar and item list`.

### Task 6: Détail et corbeille

**Files:** Create `src/components/layout/DetailPane.tsx`, `src/components/vault/PasswordField.tsx` (+ CSS, tests).

**Interfaces — Produces:**
- `PasswordField({ entryId })` : points masqués ; œil ⇒ `client.revealPassword(entryId)` et affichage ; re-clic ⇒ masqué et valeur effacée ; effacé au démontage et quand `entryId` change.
- `DetailPane` : charge `client.getEntry(selectedId)` ; grande `Avatar` + titre 22 px ; identifiant : cartes Site web, Nom d'utilisateur, Mot de passe (`PasswordField`), Notes ; note sécurisée : carte Texte ; étiquettes, favori, dates (création / modification, format français) ; historique (« Modifié le … » × n, sans mot de passe) ; actions : Modifier (callback `onEdit`), Dupliquer, Mettre à la corbeille ; pour une entrée à la corbeille : Restaurer, Supprimer définitivement (`ConfirmDialog`) ; filtre Corbeille : bouton « Vider la corbeille » (`ConfirmDialog`, irréversible). Aucun élément sélectionné ⇒ `EmptyState`.

- [ ] **Step 1: Tests qui échouent** — `detail_shows_login_fields_without_password`, `reveal_fetches_and_hides_clears`, `revealed_password_is_cleared_on_selection_change`, `secure_note_shows_text`, `trash_then_restore`, `delete_requires_confirmation`, `empty_trash_requires_confirmation`, `duplicate_selects_copy`, `history_shows_dates_only`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(layout): add detail pane and trash actions`.

### Task 7: Feuille de création et de modification

**Files:** Create `src/components/vault/EntrySheet.tsx` (+ CSS, test).

**Interfaces — Produces:** `EntrySheet({ open, mode: { kind: "create" } | { kind: "edit"; entry: EntryDetail }, onClose, onSaved(detail) })` : choix du type à la création (Identifiant / Note sécurisée), champs Titre (requis), Site web, Nom d'utilisateur, Mot de passe (création : saisi ; modification : vide = inchangé, envoyé en `password: null`), Notes / Texte, Étiquettes (saisie séparée par virgules ⇒ liste nettoyée, sans doublon), Favori ; Enregistrer désactivé si titre vide ou envoi en cours ; erreurs via `errorMessage` ; succès ⇒ `onSaved(detail)` puis fermeture ; le formulaire est remis à zéro à chaque ouverture.

- [ ] **Step 1: Tests qui échouent** — `create_login_sends_input`, `create_note_sends_input`, `edit_prefills_and_keeps_password_when_empty`, `edit_with_new_password_sends_it`, `tags_are_split_trimmed_deduplicated`, `save_disabled_without_title`, `save_error_is_shown`, `form_resets_on_reopen`.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(vault): add entry create/edit sheet`.

### Task 8: Assemblage, mode démo et vérification

**Files:** Create `src/screens/Main.tsx` (+ CSS, test) ; Modify `src/App.tsx`, `src/main.tsx`, `src/App.test.tsx`, `CLAUDE.md`.

**Interfaces — Produces:**
- `Main` : 3 colonnes (Sidebar | ItemList | DetailPane) + `EntrySheet` ; après sauvegarde, rafraîchit la liste et sélectionne l'entrée ; s'adapte à 760 px de large.
- `App` : sous `WindowFrame`, choisit l'écran selon `status` (`no_vault` ⇒ Onboarding, `restorable` ⇒ Restore, `locked` ⇒ Lock, `unlocked` ⇒ Main) avec transitions de la spec (flou + fondu 250 ms au verrouillage) ; garde le bandeau et le raccourci de style de fenêtre de la phase 2 ; démarre le rapporteur d'activité via le client.
- `main.tsx` : `realClient` sous Tauri ; `createDemoClient()` + `seedDemoEntries` seulement si `!isTauri() && import.meta.env.DEV` (import dynamique pour que le démo soit absent du build).

- [ ] **Step 1: Tests qui échouent** — `App.test.tsx` avec le client démo : `full_flow_create_lock_unlock_add_entry`, `vault_locked_event_clears_open_sheet_and_revealed_password`, `restorable_status_shows_restore_screen`, et les tests de la phase 2 toujours verts.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** `pnpm test` → PASS ; `pnpm build` puis `grep -rl "Exemple — Banque" dist/` → aucun résultat ; `pnpm check` → exit 0.
- [ ] **Step 5:** Mettre à jour `CLAUDE.md` (dossiers `screens/`, `store/`, `components/ui|layout|vault`, `ApiClient`, mode démo). Commit `feat(app): assemble screens and add dev demo mode`.

## Fin de phase

- `pnpm check` → exit 0 ; CI verte sur `phase-5-ecrans`.
- Contrôle visuel par le contrôleur : `pnpm dev` (mode démo) dans le navigateur intégré, captures clair/sombre de chaque écran, comparaison à la spec §5.4–5.5 ; correction des écarts visibles.
- `pnpm tauri dev` : la fenêtre s'ouvre, aucune erreur ; arrêter uniquement le PID lancé.
- Message au propriétaire : comment tester à la main (mot de passe de test uniquement).
