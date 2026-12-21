# Phase 1 — Fondations : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un squelette Cipher (Tauri 2 + React + TS + Vite, pnpm) qui se lance, avec lint, format, tests front et Rust, `CLAUDE.md`, et une CI verte, poussé sur un dépôt GitHub privé.

**Architecture:** Projet Tauri 2 standard à la racine du dossier (`src/` front, `src-tauri/` Rust). Aucune fonctionnalité : on retire la commande d'exemple `greet` pour partir d'une surface d'API vide. Sécurité Tauri déjà en mode restrictif (CSP stricte, capabilities minimales).

**Tech Stack:** Tauri 2, Rust stable (1.100), React 19 + TypeScript + Vite, pnpm 12, ESLint (flat config) + typescript-eslint + Prettier, Vitest + Testing Library + jsdom, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-21-cipher-design.md` (+ `PROMPT_gestionnaire_mdp.md`, sections 2, 4.1, 6, 7, 9).

## Global Constraints

- `productName` = `Cipher`, `identifier` = `com.macmaga.cipher`, version `0.1.0`.
- Fenêtre : 1000×650 par défaut, minimum 760×480 (le reste de la fenêtre = phase 2).
- CSP : `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:` — aucune ressource externe. (`'unsafe-inline'` pour les styles uniquement, requis par Motion ; à réévaluer en phase 10.)
- Capabilities : `core:default` seulement, aucune permission `fs`/`shell`.
- Code, commentaires, identifiants en anglais ; UI et README en français.
- `.gitignore` : `node_modules`, `dist`, `src-tauri/target`, `*.cipher`, `vault*`, `*.bak*`, `*.key`, `.env*`, `.claude/`.
- Fins de ligne LF dans le dépôt (`.gitattributes` `* text=auto eol=lf`).
- Commits conventionnels, terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- CI : `windows-latest` + `ubuntu-22.04` sur push/PR ; `macos-latest` seulement en `workflow_dispatch`.

## Review Focus

1. **CRLF sous Windows** : Prettier/ESLint ne doivent pas échouer à cause des fins de ligne → `.gitattributes` + `endOfLine: "lf"` (Task 1, vérifié par `pnpm format:check` en Task 2).
2. **Fichiers générés lintés** : `dist/`, `src-tauri/target/`, `src-tauri/gen/` exclus d'ESLint/Prettier (Task 2, `pnpm lint` doit passer après un build).
3. **Linux CI sans dépendances système** : installer `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf` avant `cargo` (Task 4).
4. **Lockfile non respecté en CI** : `pnpm install --frozen-lockfile` (Task 4).
5. **`cargo clippy` sans build front** : `tauri::generate_context!` exige `dist/` → la CI lance `pnpm build` avant `cargo clippy/test` (Task 4).

---

### Task 1: Scaffold Tauri 2 + React + TS

**Files:**
- Create (générés par `create-tauri-app` puis déplacés à la racine) : `package.json`, `pnpm-lock.yaml`, `index.html`, `vite.config.ts`, `tsconfig*.json`, `src/*`, `src-tauri/*`
- Modify: `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`, `src/App.tsx`
- Create: `.gitattributes`; Modify: `.gitignore`

**Interfaces:**
- Produces: scripts `pnpm dev`, `pnpm build`, `pnpm tauri dev`; crate `cipher_lib` avec `pub fn run()`.

- [ ] **Step 1:** `pnpm create tauri-app@latest cipher --template react-ts --manager pnpm --yes` dans le scratchpad, puis copier le contenu à la racine (sans écraser `.gitignore`, `docs/`, `PROMPT_gestionnaire_mdp.md`).
- [ ] **Step 2:** Régler `tauri.conf.json` selon Global Constraints (productName, identifier, version, title `Cipher`, taille, CSP). Renommer la crate en `cipher` / lib `cipher_lib`.
- [ ] **Step 3:** Supprimer la commande `greet` (Rust + front) et le plugin `opener` du scaffold ; `App.tsx` affiche simplement `Cipher` dans un `<main>`. Capabilities → `["core:default"]`.
- [ ] **Step 4:** Écrire `.gitattributes` et compléter `.gitignore`.
- [ ] **Step 5:** `pnpm install && pnpm build && cargo check --manifest-path src-tauri/Cargo.toml` → succès.
- [ ] **Step 6:** `pnpm tauri dev` → une fenêtre « Cipher » 1000×650 s'ouvre (vérification manuelle par capture).
- [ ] **Step 7:** Commit `chore: scaffold Tauri 2 + React + TypeScript app`.

### Task 2: Qualité front (ESLint, Prettier, Vitest)

**Files:**
- Create: `eslint.config.js`, `.prettierrc.json`, `.prettierignore`, `vitest.setup.ts`, `src/App.test.tsx`
- Modify: `package.json` (scripts), `vite.config.ts` (bloc `test`)

**Interfaces:**
- Produces: scripts `lint`, `format`, `format:check`, `typecheck` (`tsc --noEmit`), `test` (`vitest run`).

- [ ] **Step 1: Test qui échoue**

```tsx
// src/App.test.tsx
it("renders the app name", () => {
  render(<App />);
  expect(screen.getByRole("main")).toHaveTextContent("Cipher");
});
```

- [ ] **Step 2:** `pnpm test` → FAIL (Vitest non configuré).
- [ ] **Step 3:** Installer `vitest jsdom @testing-library/react @testing-library/jest-dom`, config `test: { environment: "jsdom", setupFiles: ["./vitest.setup.ts"], globals: true }`.
- [ ] **Step 4:** `pnpm test` → PASS.
- [ ] **Step 5:** ESLint flat config (`@eslint/js`, `typescript-eslint` recommended-type-checked, `eslint-plugin-react-hooks`, `eslint-config-prettier`), Prettier (`endOfLine: "lf"`, `printWidth: 100`), ignores `dist`, `src-tauri`, `coverage`.
- [ ] **Step 6:** `pnpm lint && pnpm format:check && pnpm typecheck && pnpm test` → tout passe.
- [ ] **Step 7:** Commit `chore: add ESLint, Prettier and Vitest`.

### Task 3: Qualité Rust + CLAUDE.md + LICENSE

**Files:**
- Create: `src-tauri/rustfmt.toml`, `CLAUDE.md`, `LICENSE` (MIT, « Macmaga »), `README.md` (ébauche en français)
- Modify: `src-tauri/Cargo.toml` (`[lints.clippy]` : `all = "deny"`), `package.json` (scripts `rust:fmt`, `rust:lint`, `rust:test`, `check` = tout)

**Interfaces:**
- Produces: `pnpm check` = lint + format:check + typecheck + test + `cargo fmt --check` + `cargo clippy --all-targets -- -D warnings` + `cargo test`.

- [ ] **Step 1:** `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` dans `src-tauri` → passe (0 test, normal à ce stade).
- [ ] **Step 2:** `CLAUDE.md` : résumé, stack, commandes, **règles de sécurité non négociables** (section 4 du prompt + corrections du design), conventions (anglais/français, commits, TDD sur la crypto, arrêt en fin de phase), lien vers spec et design.
- [ ] **Step 3:** `pnpm check` → tout passe.
- [ ] **Step 4:** Commit `chore: add Rust lint config, CLAUDE.md, license and README draft`.

### Task 4: CI minimale + dépôt GitHub privé

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: scripts de Tasks 2–3.

- [ ] **Step 1:** `ci.yml` : déclencheurs `push`, `pull_request`, `workflow_dispatch` (input booléen `macos`). Matrice `windows-latest`, `ubuntu-22.04` (+ `macos-latest` si `inputs.macos`). Étapes : checkout, `pnpm/action-setup`, `actions/setup-node` (LTS, cache pnpm), `dtolnay/rust-toolchain@stable` (`rustfmt, clippy`), `Swatinem/rust-cache` (`workspaces: src-tauri`), deps Linux (Review Focus 3), `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm check`. `permissions: contents: read`. Actions épinglées par tag majeur (épinglage par SHA en phase 10).
- [ ] **Step 2:** Commit `ci: add lint and test workflow`.
- [ ] **Step 3:** **Action utilisateur** : `gh auth login`. Puis `gh repo create Macmaga/cipher --private --source . --push`.
- [ ] **Step 4:** `gh run watch` → CI verte sur Windows et Linux.

## Fin de phase

Rapport à l'utilisateur : ce qui est fait, comment tester (`pnpm tauri dev`), état de la CI. Attendre « ok » avant la phase 2.
