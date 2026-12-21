# Phase 5 — Écrans : design

Date : 2026-12-22 · Statut : approuvé par le propriétaire (« Oui, valide »)

Complète [`2026-12-21-cipher-design.md`](2026-12-21-cipher-design.md) et
[`2026-12-22-phase-4-session-design.md`](2026-12-22-phase-4-session-design.md). Spécification de
référence : `PROMPT_gestionnaire_mdp.md` §3.1 (onboarding, déverrouillage, entrées, actions),
§5.3–5.5 (animations, mise en page, style visuel), suivie au pixel.

## Intention

Donner à Cipher ses écrans : on crée un coffre, on le déverrouille, on gère ses entrées dans
l'interface 3 colonnes, au rendu macOS sobre décrit par la spec. Le propriétaire pourra enfin
tester l'app à la main.

- **Objectifs** : onboarding, verrouillage, restauration, interface principale (barre latérale,
  liste, détail), feuilles de création/modification, corbeille ; animations de la spec ;
  thème clair/sombre automatique.
- **Non-objectifs** : presse-papiers et générateur (phase 6) ; raccourcis globaux, choix manuel
  du thème, réglages, changement du mot de passe maître (phase 7) ; restauration d'un coffre
  présent mais abîmé (phase 9).
- **Anti-objectifs** : mot de passe d'une entrée gardé dans l'interface après l'avoir masqué ou
  après verrouillage ; ressource chargée depuis Internet (favicons, polices) ; look « IA générique »
  (dégradés violets) ; copie des ressources Apple.

## Décisions

| Sujet | Décision |
|---|---|
| Robustesse | `@zxcvbn-ts/core` + `language-common` + `language-fr`, embarqués, calcul côté front (le mot de passe est déjà saisi dans le webview), score ≥ 3 exigé |
| État | React seul : contexte + réducteur ; pas de bibliothèque d'état |
| Icônes / police | `lucide-react` ; Inter embarquée (`@fontsource/inter`, OFL) en repli de la pile système |
| Accès à Rust | un `ApiClient` (interface reprenant `api.ts`) fourni par contexte ; les écrans n'appellent jamais `invoke` |
| Mode démo | hors Tauri et seulement en développement (`import.meta.env.DEV`) : faux `ApiClient` en mémoire avec données de test, pour voir les écrans dans un navigateur et les tester ; exclu du build de production |
| Raccourcis en phase 5 | Entrée (valider), Échap (fermer une feuille), flèches haut/bas dans la liste ; le reste en phase 7 |
| Dossier | le champ `folder` du modèle n'est pas exposé ; les étiquettes suffisent en V1 |

## Approches considérées

| Sujet | Retenu | Écarté | Pourquoi |
|---|---|---|---|
| Robustesse | zxcvbn-ts dans le front | crate Rust `zxcvbn` via une commande | Éviterait d'envoyer le mot de passe à Rust à chaque frappe ; il est déjà dans le webview |
| État | Contexte + réducteur | Zustand / Redux | Une dépendance de moins pour un état modeste |
| Test des écrans | Vitest + Testing Library avec le faux client | Playwright | Pas de navigateur à installer ; le contrôleur vérifie aussi visuellement dans le navigateur intégré |

## Laissé au constructeur

Découpage fin des composants, couleurs des pastilles d'initiale (palette sobre, déterministe par
titre), textes exacts (français, dans `src/i18n/fr.json`).
