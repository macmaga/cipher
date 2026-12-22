# Cipher

Cipher est un gestionnaire de mots de passe de bureau, hors ligne, dont le coffre est chiffré
localement et protégé par un mot de passe maître. Son interface s'inspire des applications macOS.
Chaque personne crée son propre coffre sur son ordinateur : l'application est partagée, jamais
les données.

**Statut : en développement (phases 1 à 10 terminées : il reste la distribution).** Pas encore utilisable.

## Fonctionnalités

- Coffre chiffré localement, mot de passe maître, verrouillage automatique.
- Copie du nom d'utilisateur et du mot de passe sans les afficher, avec effacement automatique du
  presse-papiers (30 s par défaut, seulement si son contenu n'a pas changé).
- Ouverture du site de l'entrée dans le navigateur.
- Générateur de mots de passe aléatoires et de phrases de passe, avec estimation de l'entropie.
- Testeur de robustesse d'un mot de passe, calculé hors ligne : rien n'est envoyé ni enregistré.
- Réglages : délai de verrouillage automatique et d'effacement du presse-papiers, verrouillage à la
  réduction, bouton fermer qui quitte ou masque Cipher dans la zone de notification, changement du
  mot de passe maître, emplacement du coffre.
- Sauvegarde chiffrée à exporter et à rouvrir sur un autre ordinateur, import des mots de passe de
  Chrome, Firefox et Bitwarden (CSV), export en clair après avertissements.
- Apparence : thème clair, sombre ou celui du système, fonds et couleurs d'accent au choix
  (contraste lisible garanti), fenêtre transparente ou opaque.
- Raccourcis clavier (`Ctrl` sous Windows et Linux, `⌘` sur macOS) : `N` nouvel élément,
  `F` recherche, `L` verrouiller, `C` copier le mot de passe, `B` copier le nom d'utilisateur,
  `G` générateur, `,` réglages, `Suppr` corbeille, `Échap` fermer. La liste complète est dans
  Réglages › Raccourcis.

## Sécurité

Ce que Cipher protège, ce qu'il ne protège pas et comment signaler une faille :
[docs/SECURITY.md](docs/SECURITY.md).

## Compiler depuis les sources

Prérequis :

- [Rust](https://rustup.rs/) (toolchain stable)
- [Node.js](https://nodejs.org/) (version LTS)
- [pnpm](https://pnpm.io/)
- Windows : Visual Studio Build Tools avec la charge de travail « Développement Desktop en C++ »

```sh
pnpm install
pnpm tauri dev      # lancer en développement
pnpm admin          # mode de test : coffre fictif à part, dans .admin-test/
pnpm tauri build    # produire l'installeur
```

## Licence

[MIT](LICENSE)

## Crédits

- Phrases de passe : [EFF large wordlist](https://www.eff.org/dice) de l'Electronic Frontier
  Foundation, sous licence [CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/).
