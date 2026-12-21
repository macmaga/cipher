# Phase 6 — Générateur et presse-papiers : design

Date : 2026-12-22 · Statut : approuvé par le propriétaire (« Oui, le design me convient »)

Complète [`2026-12-21-cipher-design.md`](2026-12-21-cipher-design.md) (dont la section « Demandes
du propriétaire après le test de la phase 5 ») et
[`2026-12-22-phase-5-ecrans-design.md`](2026-12-22-phase-5-ecrans-design.md). Spécification de
référence : `PROMPT_gestionnaire_mdp.md` §3.1 (actions, générateur), §4 (sécurité), corrections
acceptées n° 4, 5 et 6 du design principal.

## Intention

Rendre Cipher utilisable au quotidien : copier un identifiant ou un mot de passe en un clic sans
le laisser traîner dans le presse-papiers, ouvrir le site, créer des mots de passe solides, et
(demande du propriétaire) tester la robustesse de n'importe quel mot de passe.

- **Objectifs** : copie utilisateur / mot de passe depuis le détail ; effacement automatique du
  presse-papiers (30 s par défaut, seulement si le contenu est toujours le nôtre) ; formats
  d'exclusion Windows ; ouverture du site (http/https validé en Rust) ; générateur aléatoire et
  phrase de passe avec entropie ; testeur de mot de passe hors ligne.
- **Non-objectifs** : raccourcis `Ctrl+C`, `Ctrl+B`, `Ctrl+G` et réglage visible du délai
  (phase 7) ; liste de mots française (prévue dans le code, pas livrée) ; vérification des fuites
  HIBP (V2, réseau).
- **Anti-objectifs** : mot de passe d'une entrée envoyé à l'interface pour être copié ; mot de
  passe copié visible dans l'historique `Win+V` ou synchronisé dans le cloud ; presse-papiers vidé
  alors que l'utilisateur y a mis autre chose entre-temps ; secret copié gardé en mémoire pour
  comparer ; aléatoire maison ou biaisé ; tout appel réseau.

## Décisions

| Sujet | Décision |
|---|---|
| Presse-papiers | crate **`arboard`** côté Rust : il pose sous Windows `ExcludeClipboardContentFromMonitorProcessing`, `CanIncludeInClipboardHistory = 0`, `CanUploadToCloudClipboard = 0` (et l'équivalent quand il existe sous Linux/macOS, au mieux) |
| Copie d'un mot de passe | la commande reçoit l'**id** de l'entrée, lit le secret en Rust et l'écrit elle-même : le mot de passe ne transite jamais par le JS |
| Comparaison « toujours le nôtre » | empreinte **SHA-256(sel ‖ texte)** (crate `sha2`), sel aléatoire de 16 octets neuf à chaque copie, comparaison en temps constant (`subtle`) ; le texte copié n'est pas conservé |
| Effacement | après le délai, ou au verrouillage (manuel, automatique, sortie de l'app), seulement si l'empreinte correspond |
| Délai | préférence `clipboard_clear_seconds` (défaut 30, 0/absent = défaut, bornée 5–600) ; réglage visible en phase 7 |
| Aléatoire | crate **`rand`** avec `OsRng` (aléatoire du système), tirages uniformes sans biais de modulo |
| Générateur | calcul en Rust (commande `generate_password`), le résultat est renvoyé à l'interface pour être affiché |
| Liste de mots | EFF large wordlist (7 776 mots, CC BY 3.0) embarquée dans le binaire ; option `wordlist` dans les paramètres (seule valeur `eff_en` acceptée), pour ajouter une liste française plus tard sans changer l'interface des commandes |
| Testeur | zxcvbn déjà embarqué (phase 5), calcul **dans l'interface**, rien envoyé à Rust ni enregistré ; champ vidé à la fermeture |
| Ouverture du site | `tauri-plugin-opener` appelé **depuis Rust** (commande `open_entry_url(id)`), URL lue dans le coffre et validée (http/https, hôte présent) ; aucune permission opener donnée au JS |
| Place dans l'interface | bouton « Générateur » (baguette) à côté du `+` de la liste → feuille à deux onglets **Générer** / **Tester** ; dans la feuille d'une entrée, une baguette dans le champ mot de passe déplie le générateur en ligne avec « Utiliser » (pas de feuille empilée) |

## Approches considérées

| Sujet | Retenu | Écarté | Pourquoi |
|---|---|---|---|
| Presse-papiers | `arboard` en Rust | `tauri-plugin-clipboard-manager` ; Win32 brut via `windows` | le plugin ne pose pas les formats d'exclusion et ferait passer le secret par le JS ; Win32 brut = plus de code `unsafe` à maintenir pour le même résultat |
| Aléatoire | `rand` + `OsRng` | échantillonnage manuel sur `getrandom` | bibliothèque reconnue, uniformité déjà prouvée : pas de rejet maison |
| Générateur dans une entrée | panneau en ligne dans la feuille | seconde feuille par-dessus | les feuilles empilées se ferment ensemble sur Échap (limite connue de la phase 5) |

## Générateur — valeurs

- **Aléatoire** : longueur 8–128 (défaut 20) ; jeux minuscules, majuscules, chiffres, symboles
  (tous cochés par défaut) ; « exclure les ambigus » (décoché par défaut) retire `0 O 1 l I`.
  Symboles : `!#$%&*+-=?@^_~.,:;()[]{}` (sans guillemets, barre oblique inverse ni espace, pour
  éviter les soucis de saisie). Chaque jeu coché apparaît au moins une fois (tirage recommencé
  en entier tant que ce n'est pas le cas, ce qui garde la distribution uniforme sur les mots de
  passe valides). Au moins un jeu obligatoire. Entropie affichée : `longueur × log2(taille du
  jeu)`.
- **Phrase de passe** : 4–10 mots (défaut 5) ; séparateur `-` (défaut), espace, `.`, `_`, `,` ;
  majuscule initiale à chaque mot (décochée par défaut) ; chiffre (décoché par défaut) : un
  chiffre aléatoire ajouté à la fin d'un mot tiré au hasard. Entropie : `mots × log2(7776)`,
  + `log2(10) + log2(mots)` avec le chiffre.
- Paramètres hors bornes ou aucun jeu coché : erreur `invalid_input`, jamais de panique.
- Libellé de force à côté de l'entropie : < 60 bits « Faible », < 80 « Correct », < 100 « Fort »,
  ≥ 100 « Excellent ».

## Testeur — contenu

Champ mot de passe (œil pour afficher), jauge de la phase 5, puis : score en mots, entropie
estimée (`log2` du nombre d'essais estimé par zxcvbn), temps de cassage estimé (attaque hors
ligne sur un hachage lent, formulation française de zxcvbn-ts), avertissement et suggestions de
zxcvbn en français. Mention : « Calculé sur cet ordinateur. Rien n'est envoyé ni enregistré. »

## Interface

- **Détail** : sur les lignes Utilisateur et Mot de passe, bouton copier visible au survol et au
  focus clavier ; sur la ligne Site web, bouton « Ouvrir » si l'URL est http/https. Après une
  copie, message discret (`role="status"`) : « Copié · effacé du presse-papiers dans 30 s » (délai
  renvoyé par Rust).
- **Feuille Générateur** : onglets Générer / Tester ; Générer = mode (Aléatoire / Phrase de
  passe), options, résultat en police à chasse fixe, entropie + libellé, boutons « Régénérer » et
  « Copier ». Nouveau tirage à chaque changement d'option. Tout est effacé à la fermeture.
- **Feuille d'une entrée** : baguette dans le champ mot de passe → panneau Générer en ligne avec
  « Utiliser », qui remplit le champ et replie le panneau.
- Erreur de presse-papiers : message générique « Impossible d'accéder au presse-papiers. »
  (nouveau code `clipboard_unavailable`).

## Sécurité

- Les secrets lus pour la copie restent en `Zeroizing` et sont effacés après l'écriture ; le texte
  relu au moment d'effacer aussi.
- Le mot de passe généré et le texte du testeur vivent dans l'interface (ils sont affichés) :
  état local, vidé à la fermeture, jamais journalisé.
- Limites à ajouter à `docs/SECURITY.md` en phase 10 : le système d'exploitation garde une copie
  tant que le presse-papiers n'est pas vidé ; un gestionnaire de presse-papiers tiers peut ignorer
  les formats d'exclusion ; le mot de passe généré passe par l'IPC en `String`.

## Tests

Rust (TDD, obligatoires) : longueurs, jeux respectés, aucun caractère exclu, chaque jeu coché
présent, distribution grossièrement uniforme sur un gros échantillon, phrase de passe (nombre de
mots, mots de la liste, séparateur, majuscule, chiffre), entropies, paramètres invalides ;
liste EFF (7 776 mots uniques) ; empreinte (même texte = correspond, autre texte = non, sel
différent à chaque copie) ; effacement seulement si inchangé (faux presse-papiers) ; validation
d'URL. Front : boutons copier / ouvrir, message, générateur (options, régénérer, utiliser),
testeur (score, conseils, champ vidé à la fermeture).

## Laissé au constructeur

Versions exactes de `arboard`, `rand`, `sha2`, `tauri-plugin-opener`, `url` (vérifiées à
l'installation) ; API exacte d'exclusion d'`arboard` par plateforme ; conservation de l'instance
`arboard` sous Linux pour que le contenu survive ; forme du curseur de longueur.
