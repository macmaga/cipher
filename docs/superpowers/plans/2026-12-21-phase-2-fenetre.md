# Phase 2 — Fenêtre façon macOS : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une fenêtre Cipher au comportement macOS (barre de titre, feux tricolores, animations), avec deux styles conservés en option (Transparent / Opaque) choisis par un réglage persistant et appliqués à la création de la fenêtre, feux natifs sur macOS, et un build macOS téléchargeable pour test.

**Architecture:** L'API fenêtre de Tauri est enveloppée dans `src/lib/window.ts` derrière une interface `WindowControls` injectée par contexte React — les composants sont testables avec un faux, et l'app tourne dans un navigateur sans Tauri (no-op). `WindowFrame` gère les animations (Motion) et l'état actif/inactif ; `TitleBar` porte la zone déplaçable ; `TrafficLights` est en CSS pur. Côté Rust, `preferences.rs` lit/écrit `preferences.json` (non secret) et `window.rs` crée la fenêtre `main` au démarrage selon le style ; trois commandes Tauri exposent le style et le redémarrage. Le front lit le style par commande et affiche un bandeau « Redémarrer pour appliquer » après un changement.

**Tech Stack:** Tauri 2 (`@tauri-apps/api` window + core `invoke`, `WebviewWindowBuilder` côté Rust, feature `macos-private-api`), `tauri-plugin-window-state`, serde/serde_json, React 19, `motion` (import `motion/react`), CSS Modules, Vitest + Testing Library, `cargo test` (avec `tempfile` en dev-dependency).

**Spec:** `docs/superpowers/specs/2026-12-21-phase-2-fenetre-design.md` (+ `PROMPT_gestionnaire_mdp.md` §5.1–5.3, §5.5, `docs/superpowers/specs/2026-12-21-cipher-design.md`).

## Global Constraints

- Feux : diamètre **12 px**, espacement **8 px**, à **20 px** du bord gauche, centrés verticalement dans la barre de **52 px**.
- Couleurs : rouge `#FF5F57` bordure `#E0443E` ; jaune `#FEBC2E` bordure `#DEA123` ; vert `#28C840` bordure `#1AAB29`.
- Symboles SVG ~6 px, couleur `rgba(0,0,0,0.5)`, visibles **au survol du groupe** (pas bouton par bouton) : `×` rouge, `−` jaune, deux flèches diagonales opposées vert.
- Enfoncé : `filter: brightness(0.85)`. Inactif : `#DDDDDD` (clair) / `#4D4D4D` (sombre), sans symboles, couleurs retrouvées au survol.
- `aria-label` : « Fermer », « Réduire », « Agrandir » ; boutons focusables au clavier.
- Rouge → animation fermeture puis fermeture de l'app. Jaune → animation réduction puis `minimize()`. Vert → `toggleMaximize()` ; avec `Alt` → bascule plein écran.
- Double-clic sur la barre de titre = agrandir/restaurer ; barre entièrement déplaçable sauf boutons/champs.
- Animations (uniquement `transform` + `opacity`) :
  - ouverture : `scale(0.96)`, opacité 0 → `scale(1)`, opacité 1, **220 ms**, `cubic-bezier(0.2, 0.9, 0.3, 1)` ;
  - fermeture : `scale(1→0.94)` + opacité 1→0, **180 ms**, `ease-in` ;
  - réduction : `transform-origin: bottom center`, `scaleX 1→0.3`, `scaleY 1→0.05`, `translateY` vers le bas, opacité → 0, **350 ms**, `cubic-bezier(0.4, 0, 0.2, 1)` ; animation inverse au retour.
  - `prefers-reduced-motion` : toutes réduites à un simple fondu.
- Fenêtre : coins **10 px**, bordure intérieure `1px rgba(255,255,255,0.08)` (sombre) / `rgba(0,0,0,0.08)` (clair). Fond : clair `#F5F5F7`, sombre `#1E1E1E`. Thème suivi via `prefers-color-scheme` (choix manuel = phase 7).
- Police : `-apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", Inter, sans-serif` (Inter embarquée = phase 9), corps 13 px.
- Taille 1000×650, min 760×480, taille/position mémorisées.
- Textes d'UI en français dans `src/i18n/fr.json` ; code en anglais.
- Capabilities : seulement les permissions fenêtre réellement utilisées (liste en Task 1).
- Commits conventionnels terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. `pnpm check` vert à la fin de chaque tâche.

## Review Focus

1. **Double fermeture / double clic pendant une animation** : un second clic sur rouge/jaune pendant l'animation ne doit rien relancer ni planter → test « ignores clicks while an exit animation runs » (Task 3).
2. **Retour de réduction** : après `minimize()`, la fenêtre restaurée doit réapparaître pleinement visible (animation inverse), jamais rester à opacité 0 → test « restores content when the window regains focus after minimize » (Task 3).
3. **Alt+clic vert en plein écran** : doit basculer (sortir du plein écran si déjà dedans), pas seulement y entrer → test « Alt+click toggles fullscreen off when already fullscreen » (Task 2).
4. **Hors Tauri (navigateur, tests)** : l'app ne doit pas planter si l'API Tauri est absente → test « createWindowControls returns no-op controls outside Tauri » (Task 1).
5. **`preferences.json` absent, vide, corrompu ou avec une valeur inconnue** : l'app doit démarrer avec le style par défaut, sans panique ni perte du reste → tests « load_returns_defaults_when_file_missing », « load_returns_defaults_when_file_corrupt », « load_ignores_unknown_window_style » (Task 4). (Le double-clic sur un feu reste couvert par son test en Task 3.)

---

### Task 1: Fondations fenêtre (tokens, plateforme, API fenêtre, permissions)

**Files:**
- Create: `src/styles/tokens.css`, `src/styles/global.css`, `src/lib/platform.ts`, `src/lib/window.ts`, `src/lib/WindowControlsContext.tsx`, `src/i18n/fr.json`, `src/lib/platform.test.ts`, `src/lib/window.test.ts`
- Modify: `src/main.tsx` (importer `global.css`), `src-tauri/capabilities/default.json`, `package.json` (dépendance `motion`)

**Interfaces:**
- Produces:
  - `type Platform = "macos" | "windows" | "linux"` ; `detectPlatform(userAgent: string): Platform` ; `currentPlatform(): Platform`.
  - `interface WindowControls { close(): Promise<void>; minimize(): Promise<void>; toggleMaximize(): Promise<void>; isFullscreen(): Promise<boolean>; setFullscreen(on: boolean): Promise<void>; show(): Promise<void>; onFocusChanged(cb: (focused: boolean) => void): Promise<() => void>; }`
  - `createWindowControls(): WindowControls` — enveloppe `getCurrentWindow()` si `isTauri()`, sinon objet no-op (promesses résolues, `onFocusChanged` renvoie un désabonnement vide).
  - `WindowControlsProvider` (prop `controls`) et `useWindowControls(): WindowControls`.
  - `fr.json` : `{ "window": { "close": "Fermer", "minimize": "Réduire", "maximize": "Agrandir" } }`.
  - `tokens.css` : variables `--window-bg`, `--window-border`, `--text`, `--radius-window` (10px), `--titlebar-height` (52px), couleurs des feux et de l'état inactif, en clair et en sombre (`@media (prefers-color-scheme: dark)`).

- [ ] **Step 1: Tests qui échouent**

```ts
// platform.test.ts
it.each([
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15", "macos"],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120", "windows"],
  ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15", "linux"],
])("detectPlatform(%s) is %s", (ua, expected) => {
  expect(detectPlatform(ua)).toBe(expected);
});
// window.test.ts
it("createWindowControls returns no-op controls outside Tauri", async () => {
  const c = createWindowControls();
  await expect(c.close()).resolves.toBeUndefined();
  await expect(c.isFullscreen()).resolves.toBe(false);
  const unlisten = await c.onFocusChanged(() => {});
  expect(() => unlisten()).not.toThrow();
});
```

- [ ] **Step 2:** `pnpm test` → FAIL (modules absents).
- [ ] **Step 3:** Implémenter `platform.ts`, `window.ts`, le contexte, `fr.json`, `tokens.css`, `global.css` (reset minimal, police, 13 px, `html, body, #root { height: 100%; margin: 0 }`, fond transparent sur `html/body` pour la variante A). Installer `motion`.
- [ ] **Step 4:** `pnpm test` → PASS.
- [ ] **Step 5:** Capabilities : `core:default` + `core:window:allow-close`, `core:window:allow-minimize`, `core:window:allow-toggle-maximize`, `core:window:allow-internal-toggle-maximize`, `core:window:allow-start-dragging`, `core:window:allow-set-fullscreen`, `core:window:allow-show`. Vérifier les noms exacts dans `src-tauri/gen/schemas/` après un `cargo check`.
- [ ] **Step 6:** `pnpm check` → vert. Commit `feat(window): add design tokens, platform detection and window controls`.

### Task 2: TrafficLights (CSS pur)

**Files:**
- Create: `src/components/window/TrafficLights.tsx`, `TrafficLights.module.css`, `TrafficLights.test.tsx`

**Interfaces:**
- Consumes: `useWindowControls()`, `fr.json` (Task 1).
- Produces: `<TrafficLights inactive: boolean onClose: () => void onMinimize: () => void />` — `onClose`/`onMinimize` sont fournis par `WindowFrame` (qui joue l'animation avant l'appel natif) ; le vert appelle directement `toggleMaximize()` ou, avec Alt, `setFullscreen(!(await isFullscreen()))`. Le groupe porte `data-inactive` quand `inactive`.

- [ ] **Step 1: Tests qui échouent** (faux `WindowControls` via `WindowControlsProvider`, `vi.fn()` résolus)

```tsx
it("renders three buttons labelled Fermer, Réduire, Agrandir", ...)       // getByRole("button", { name })
it("calls onClose when the red light is clicked", ...)
it("calls onMinimize when the yellow light is clicked", ...)
it("toggles maximize when the green light is clicked", ...)               // controls.toggleMaximize called once
it("Alt+click enters fullscreen when not fullscreen", ...)                // isFullscreen → false ⇒ setFullscreen(true)
it("Alt+click toggles fullscreen off when already fullscreen", ...)       // isFullscreen → true ⇒ setFullscreen(false)
it("activates a light with the keyboard", ...)                            // focus + Enter on Fermer ⇒ onClose
it("marks the group inactive", ...)                                       // inactive ⇒ group has data-inactive
```

- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter. Le groupe est un `div` (rôle `group`) ; les symboles SVG sont toujours dans le DOM et rendus visibles par CSS `:hover` sur le groupe ; état inactif par `[data-inactive]` (gris, symboles cachés, couleurs revenues sur `:hover`) ; anneau de focus visible. Les boutons ne sont pas dans la zone de déplacement.
- [ ] **Step 4:** `pnpm test` → PASS ; `pnpm check` → vert.
- [ ] **Step 5:** Commit `feat(window): add macOS-style traffic lights`.

### Task 3: TitleBar + WindowFrame + animations

**Files:**
- Create: `src/components/window/TitleBar.tsx`, `TitleBar.module.css`, `WindowFrame.tsx`, `WindowFrame.module.css`, `windowAnimations.ts`, `WindowFrame.test.tsx`
- Modify: `src/App.tsx` (rend `<WindowFrame>` avec un contenu placeholder « Cipher »), `src/main.tsx` (fournit `createWindowControls()` via le provider), `src/App.test.tsx` si besoin

**Interfaces:**
- Consumes: `TrafficLights` (Task 2), `WindowControls`, `currentPlatform()` (Task 1).
- Produces:
  - `windowAnimations.ts` : variantes Motion `open`, `close`, `minimize`, `restore` et `reducedMotion` (fondu), valeurs exactes des Global Constraints.
  - `<WindowFrame platform?: Platform>{children}</WindowFrame>` : au montage appelle `controls.show()` puis joue `open` ; s'abonne à `onFocusChanged` (inactif ⇔ `focused === false`) ; rouge = joue `close` puis `controls.close()` ; jaune = joue `minimize` puis `controls.minimize()`, puis au prochain `focused === true` joue `restore` ; ignore les clics rouge/jaune pendant une animation de sortie. Sur `macos`, ne rend pas `TrafficLights` (feux natifs) mais garde une barre de 52 px déplaçable avec une marge gauche pour les feux natifs.
  - `<TitleBar>` : `data-tauri-drag-region` sur la zone vide ; double-clic sur la zone vide = `toggleMaximize()` ; un double-clic sur un bouton ne la déclenche pas.

- [ ] **Step 1: Tests qui échouent** (faux `WindowControls` ; `matchMedia` simulé ; durées d'animation neutralisées par `MotionGlobalConfig.skipAnimations = true` dans le test)

```tsx
it("shows the window on mount", ...)                                           // controls.show called once
it("closes the window after the close animation", ...)                          // click Fermer ⇒ await ⇒ controls.close called
it("minimizes the window after the minimize animation", ...)
it("ignores clicks while an exit animation runs", ...)                          // 2 clicks on Fermer ⇒ close called once
it("restores content when the window regains focus after minimize", ...)       // minimize, emit focus(true) ⇒ frame visible (opacity not "0")
it("marks the frame inactive when the window loses focus", ...)                // emit focus(false) ⇒ TrafficLights group has data-inactive
it("double-click on the empty title bar toggles maximize", ...)
it("double-click on a traffic light does not toggle maximize", ...)
it("uses a fade only when reduced motion is requested", ...)                    // matchMedia reduce ⇒ windowAnimations.reducedMotion used (assert via data-motion="reduced" on the frame)
it("does not render HTML traffic lights on macOS", ...)                        // platform="macos" ⇒ queryByRole("button", { name: "Fermer" }) null
```

- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter. `WindowFrame` : conteneur arrondi 10 px, bordure intérieure, fond `--window-bg`, `transform-origin: bottom center` pour la réduction. Le cadre expose `data-motion="reduced" | "full"`. Style : prop `windowStyle: "transparent" | "opaque"` (défaut `"opaque"`) → `data-window-style` sur le cadre ; en transparent, fond semi-opaque `--window-bg-translucent` et `html, body` transparents, sans marge supplémentaire. Test : « applies the transparent style class » (`windowStyle="transparent"` ⇒ `data-window-style="transparent"`).
- [ ] **Step 4:** `pnpm test` → PASS ; `pnpm check` → vert.
- [ ] **Step 5:** Vérification visuelle (contrôleur) : `pnpm dev` dans le navigateur intégré, capture clair et sombre ; feux, survol du groupe, barre de 52 px.
- [ ] **Step 6:** Commit `feat(window): add title bar, window frame and macOS-style animations`.

### Task 4: Préférences + création de la fenêtre selon le style (Rust)

**Files:**
- Create: `src-tauri/src/preferences.rs`, `src-tauri/src/window.rs`, `src-tauri/src/commands.rs`, `src-tauri/tauri.macos.conf.json`
- Modify: `src-tauri/tauri.conf.json` (retirer le tableau `app.windows` ; `app.macOSPrivateApi: true`), `src-tauri/Cargo.toml` (feature tauri `macos-private-api`, `tauri-plugin-window-state`, dev-dep `tempfile`), `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json` si nécessaire

**Interfaces:**
- Consumes: `WindowFrame` appelle `controls.show()` au montage (Task 3) — la fenêtre est créée invisible.
- Produces:
  - `#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)] #[serde(rename_all = "lowercase")] pub enum WindowStyle { Transparent, Opaque }` ; `WindowStyle::platform_default() -> WindowStyle` (Windows → Opaque, macOS → Transparent, Linux → Opaque) ; `WindowStyle::effective(self) -> WindowStyle` (Linux → toujours Opaque).
  - `#[derive(Serialize, Deserialize, Default…)] pub struct Preferences { pub window_style: Option<WindowStyle> }` (champs inconnus tolérés) ; `Preferences::window_style_or_default(&self) -> WindowStyle`.
  - `pub fn load(path: &Path) -> Preferences` — jamais d'erreur ni de panique : fichier absent / vide / JSON invalide / valeur inconnue ⇒ `Preferences::default()` (valeur inconnue ⇒ `window_style: None`).
  - `pub fn save(path: &Path, prefs: &Preferences) -> std::io::Result<()>` — crée le dossier parent, écrit un fichier temporaire voisin puis `rename`.
  - `pub fn preferences_path(app: &AppHandle) -> PathBuf` = `app.path().app_config_dir()?/preferences.json`.
  - `window.rs` : `pub fn create_main_window(app: &AppHandle, style: WindowStyle) -> tauri::Result<WebviewWindow>` — label `"main"`, titre `Cipher`, 1000×650, min 760×480, `visible(false)` ; Windows/Linux : `decorations(false)` ; macOS : `title_bar_style(Overlay)`, `hidden_title(true)`, `traffic_light_position` centrant les feux natifs sur la barre de 52 px (point de départ `LogicalPosition::new(20.0, 20.0)`) ; Transparent : `transparent(true)` + effet Mica (Windows) / vibrancy `Sidebar` (macOS) ; Opaque : `transparent(false)` ; `shadow(true)`.
  - `commands.rs` : `#[tauri::command] get_window_style(app) -> WindowStyle` (style effectif courant), `#[tauri::command] set_window_style(app, style: WindowStyle) -> Result<bool, String>` (enregistre ; renvoie `true` = redémarrage nécessaire si différent du style de la fenêtre en cours, message d'erreur générique en français sans chemin), `#[tauri::command] restart_app(app) -> ()` (`app.restart()`). Le style de la fenêtre en cours est gardé dans un `State<CurrentWindowStyle>`.
  - `lib.rs` : `setup` lit les préférences, crée la fenêtre, enregistre `tauri-plugin-window-state` avec des `StateFlags` **sans** `VISIBLE`, `invoke_handler` avec exactement ces 3 commandes.

- [ ] **Step 1: Tests Rust qui échouent** (dans `preferences.rs`, `tempfile::tempdir()`)

```rust
#[test] fn load_returns_defaults_when_file_missing()   // load(dir/"nope.json") == Preferences::default()
#[test] fn load_returns_defaults_when_file_empty()     // fichier "" ⇒ default
#[test] fn load_returns_defaults_when_file_corrupt()   // "{not json" ⇒ default
#[test] fn load_ignores_unknown_window_style()         // {"window_style":"neon"} ⇒ window_style == None
#[test] fn save_then_load_roundtrips()                 // Some(Transparent) ⇒ save ⇒ load == Some(Transparent)
#[test] fn save_creates_missing_parent_directory()     // dir/a/b/preferences.json
#[test] fn window_style_serializes_lowercase()         // serde_json::to_string(&Transparent) == "\"transparent\""
#[test] fn linux_effective_style_is_always_opaque()    // #[cfg(target_os = "linux")] Transparent.effective() == Opaque
```

- [ ] **Step 2:** `pnpm rust:test` → FAIL (module absent).
- [ ] **Step 3:** Implémenter `preferences.rs` (valeur inconnue : désérialiser `window_style` via un champ intermédiaire `Option<String>` ou `#[serde(default, deserialize_with = …)]` qui renvoie `None` au lieu d'échouer).
- [ ] **Step 4:** `pnpm rust:test` → PASS.
- [ ] **Step 5:** Implémenter `window.rs`, `commands.rs`, `lib.rs`, configs. Vérifier les noms exacts des méthodes de `WebviewWindowBuilder` (Tauri 2) dans la doc de la version verrouillée ; tout ce qui est spécifique à macOS derrière `#[cfg(target_os = "macos")]`.
- [ ] **Step 6:** `pnpm check` → vert (clippy `-D warnings` inclus).
- [ ] **Step 7:** Lancer `pnpm tauri dev` en arrière-plan ; logs : compilation OK, pas de panique, processus lancé ; supprimer le `preferences.json` de test créé s'il y en a un **uniquement s'il a été créé par ce lancement** (sinon le laisser) ; arrêter uniquement ses propres processus.
- [ ] **Step 8:** Commit `feat(window): create the main window from the persisted window style`.

### Task 5: Style côté front + bandeau « Redémarrer pour appliquer » + raccourci de test

**Files:**
- Create: `src/lib/windowStyle.ts`, `src/components/window/RestartBanner.tsx`, `RestartBanner.module.css`, `src/lib/windowStyle.test.ts`, `src/components/window/RestartBanner.test.tsx`
- Modify: `src/App.tsx` (lit le style, le passe à `WindowFrame`, gère le raccourci et le bandeau), `src/i18n/fr.json`

**Interfaces:**
- Consumes: commandes `get_window_style`, `set_window_style`, `restart_app` (Task 4) ; `WindowFrame` prop `windowStyle` (Task 3).
- Produces:
  - `type WindowStyle = "transparent" | "opaque"` ; `interface WindowStyleApi { get(): Promise<WindowStyle>; set(style: WindowStyle): Promise<boolean>; restart(): Promise<void>; }` ; `createWindowStyleApi(): WindowStyleApi` (via `invoke` si `isTauri()`, sinon no-op : `get` → `"opaque"`, `set` → `false`) ; `toggleStyle(s: WindowStyle): WindowStyle`.
  - `isWindowStyleShortcut(e: KeyboardEvent): boolean` — `Ctrl+Alt+Shift+W` (sur macOS `Cmd+Ctrl+Shift+W`, sans Alt : Option modifie `e.key`), insensible à la casse de la touche.
  - `<RestartBanner onRestart: () => void onDismiss: () => void />` — texte « Redémarrer pour appliquer », boutons « Redémarrer » et « Plus tard » ; rôle `status`.
  - `fr.json` : clés `windowStyle.restartToApply`, `windowStyle.restart`, `windowStyle.later`.

- [ ] **Step 1: Tests qui échouent**

```ts
it("toggleStyle switches between transparent and opaque", ...)
it("isWindowStyleShortcut accepts Ctrl+Alt+Shift+W", ...)          // new KeyboardEvent("keydown", { key: "W", ctrlKey, altKey, shiftKey })
it("isWindowStyleShortcut rejects W without all modifiers", ...)
it("createWindowStyleApi returns opaque and no restart outside Tauri", ...)
it("RestartBanner shows the restart message and calls onRestart", ...)
it("App shows the restart banner after the shortcut when a restart is required", ...)  // faux WindowStyleApi : set → true
it("App does not show the banner when no restart is required", ...)                    // set → false
```

- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter. `App` reçoit le `WindowStyleApi` par contexte ou prop (injectable en test), écoute `keydown` sur `window`, appelle `set(toggleStyle(current))`, affiche le bandeau si `true`. Commentaire `// TEMPORARY (phase 2): replaced by the Appearance panel in phase 7` sur le raccourci.
- [ ] **Step 4:** `pnpm test` → PASS ; `pnpm check` → vert.
- [ ] **Step 5:** Commit `feat(window): add window style switch with restart banner`.

### Task 6: Build macOS de test (workflow manuel, NON lancé)

**Files:**
- Create: `.github/workflows/macos-preview.yml`, `docs/test-macos.md`

**Interfaces:**
- Consumes: `create_main_window` macOS (Task 4).

- [ ] **Step 1:** Workflow `workflow_dispatch` uniquement, `permissions: contents: read`, `macos-latest`, cibles Rust `aarch64-apple-darwin` + `x86_64-apple-darwin`, `pnpm install --frozen-lockfile`, `pnpm tauri build --target universal-apple-darwin --bundles app`, archive `tar` de `Cipher.app`, `actions/upload-artifact@v4` (`cipher-macos-preview`, rétention 7 jours). Ajouter `bundle.macOS.signingIdentity: "-"` dans `tauri.macos.conf.json`.
- [ ] **Step 2:** `docs/test-macos.md` (français) : lancer le workflow depuis l'onglet Actions, télécharger l'artefact, décompresser, `xattr -cr Cipher.app`, ouvrir ; vérifier feux natifs alignés, déplacement, double-clic, animations, bascule de style (`Cmd+Ctrl+Shift+W` puis redémarrer).
- [ ] **Step 3:** `pnpm format:check` → vert. Commit `ci: add manual macOS preview build`. **Ne pas lancer le workflow.**

## Fin de phase

Le contrôleur pousse la branche et vérifie la CI (Windows + Linux). L'utilisateur teste sous Windows : style Opaque (défaut) puis Transparent via `Ctrl+Alt+Shift+W` → « Redémarrer » — déplacement, double-clic, redimensionnement par les bords, snap, ombre, animations. Puis l'app macOS (workflow lancé par l'utilisateur). Attendre son « ok » avant de fusionner.
