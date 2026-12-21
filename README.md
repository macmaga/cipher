# Cipher

Cipher est un gestionnaire de mots de passe de bureau, hors ligne, dont le coffre est chiffré
localement et protégé par un mot de passe maître. Son interface s'inspire des applications macOS.
Chaque personne crée son propre coffre sur son ordinateur : l'application est partagée, jamais
les données.

**Statut : en développement (phase 1).** Pas encore utilisable.

## Compiler depuis les sources

Prérequis :

- [Rust](https://rustup.rs/) (toolchain stable)
- [Node.js](https://nodejs.org/) (version LTS)
- [pnpm](https://pnpm.io/)
- Windows : Visual Studio Build Tools avec la charge de travail « Développement Desktop en C++ »

```sh
pnpm install
pnpm tauri dev      # lancer en développement
pnpm tauri build    # produire l'installeur
```

## Licence

[MIT](LICENSE)
