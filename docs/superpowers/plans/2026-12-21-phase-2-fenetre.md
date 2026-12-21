# Phase 2 — Fenêtre façon macOS : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une fenêtre Cipher au comportement macOS (barre de titre, feux tricolores, animations), en deux variantes Windows à comparer (A transparente, B opaque), feux natifs sur macOS, et un build macOS téléchargeable pour test.

**Architecture:** L'API fenêtre de Tauri est enveloppée dans `src/lib/window.ts` derrière une interface `WindowControls` injectée par contexte React — les composants sont testables avec un faux, et l'app tourne dans un navigateur sans Tauri (no-op). `WindowFrame` gère les animations (Motion) et l'état actif/inactif ; `TitleBar` porte la zone déplaçable ; `TrafficLights` est en CSS pur. Les variantes Windows sont deux configs Tauri ; la variante est connue du front via le mode Vite.

**Tech Stack:** Tauri 2 (`@tauri-apps/api` window), `tauri-plugin-window-state`, React 19, `motion` (import `motion/react`), CSS Modules, Vitest + Testing Library.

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
5. **Double-clic sur un bouton de la barre** : ne doit pas agrandir la fenêtre (le double-clic d'agrandissement ne vaut que pour la zone vide) → test « double-click on a traffic light does not toggle maximize » (Task 3).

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
- [ ] **Step 3:** Implémenter. `WindowFrame` : conteneur arrondi 10 px, bordure intérieure, fond `--window-bg`, `transform-origin: bottom center` pour la réduction. Le cadre expose `data-motion="reduced" | "full"`. Variante A/B : `import.meta.env.MODE === "transparent"` ajoute une classe sans marge supplémentaire (fond via tokens).
- [ ] **Step 4:** `pnpm test` → PASS ; `pnpm check` → vert.
- [ ] **Step 5:** Vérification visuelle (contrôleur) : `pnpm dev` dans le navigateur intégré, capture clair et sombre ; feux, survol du groupe, barre de 52 px.
- [ ] **Step 6:** Commit `feat(window): add title bar, window frame and macOS-style animations`.

### Task 4: Configs Tauri (Windows A/B, macOS) + mémorisation de la fenêtre

**Files:**
- Create: `src-tauri/tauri.windows.conf.json` (variante B), `src-tauri/tauri.transparent.conf.json` (variante A, passée en `--config`), `src-tauri/tauri.macos.conf.json`, `src-tauri/tauri.linux.conf.json`
- Modify: `src-tauri/tauri.conf.json` (`visible: false`), `src-tauri/Cargo.toml` + `src-tauri/src/lib.rs` (`tauri-plugin-window-state`), `package.json` (scripts `tauri:dev` = B, `tauri:dev:transparent` = A)

**Interfaces:**
- Consumes: `WindowFrame` appelle `controls.show()` au montage (Task 3).
- Produces: scripts `pnpm tauri:dev` (B) et `pnpm tauri:dev:transparent` (A, `tauri dev --config src-tauri/tauri.transparent.conf.json`, qui surcharge `build.beforeDevCommand` en `pnpm dev --mode transparent`).

- [ ] **Step 1:** Windows B : `decorations: false`, `transparent: false`, `shadow: true`. Linux : `decorations: false`, `transparent: false`. A : `transparent: true`, `shadow: true`, `windowEffects: { "effects": ["mica"] }`. macOS : `decorations: true`, `titleBarStyle: "Overlay"`, `hiddenTitle: true`, `trafficLightPosition: { "x": 20, "y": 20 }` (ajuster pour centrer sur 52 px), `bundle.macOS.signingIdentity: "-"`.
- [ ] **Step 2:** `tauri-plugin-window-state` enregistré dans `lib.rs` avec des `StateFlags` **sans** `VISIBLE` (c'est le front qui affiche la fenêtre après l'animation d'ouverture). Fenêtre `visible: false` dans la config de base.
- [ ] **Step 3:** `pnpm check` → vert.
- [ ] **Step 4:** Lancer `pnpm tauri:dev` puis `pnpm tauri:dev:transparent` en arrière-plan ; vérifier dans les logs : compilation OK, pas de panique, processus lancé ; arrêter uniquement ses propres processus.
- [ ] **Step 5:** Commit `feat(window): add per-platform window configs and window-state`.

### Task 5: Build macOS de test

**Files:**
- Create: `.github/workflows/macos-preview.yml`, `docs/test-macos.md`

**Interfaces:**
- Consumes: `tauri.macos.conf.json` (Task 4).

- [ ] **Step 1:** Workflow `workflow_dispatch` uniquement, `permissions: contents: read`, `macos-latest`, cibles Rust `aarch64-apple-darwin` + `x86_64-apple-darwin`, `pnpm install --frozen-lockfile`, `pnpm tauri build --target universal-apple-darwin --bundles app`, archive `tar` de `Cipher.app` (préserve les permissions), `actions/upload-artifact@v4` (`cipher-macos-preview`, rétention 7 jours).
- [ ] **Step 2:** `docs/test-macos.md` (français) : lancer le workflow depuis l'onglet Actions, télécharger l'artefact, décompresser, `xattr -cr Cipher.app` (app non signée), ouvrir ; ce qu'il faut vérifier (feux natifs alignés sur la barre, déplacement, double-clic, animations).
- [ ] **Step 3:** `pnpm format:check` → vert. Commit `ci: add manual macOS preview build`.

## Fin de phase

Le contrôleur pousse la branche, vérifie la CI, lance `macos-preview`. L'utilisateur teste A et B sous Windows (`pnpm tauri:dev`, `pnpm tauri:dev:transparent`) — déplacement, double-clic, redimensionnement par les bords, snap, ombre, animations — puis l'app macOS. Selon son choix, une petite tâche de suivi supprime la variante écartée. Attendre son « ok » avant la phase 3.
