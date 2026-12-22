# Phase 7 — Réglages, thèmes, raccourcis, i18n : design

Date : 2026-12-22 · Statut : approuvé par le propriétaire (« OK pour la phase 7, avec le panneau
Apparence (fond, transparent/opaque, couleurs, etc.) comme prévu. Continue sans me redemander »)

Complète [`2026-12-21-cipher-design.md`](2026-12-21-cipher-design.md) (section « Demandes du
propriétaire ») et [`2026-12-22-phase-6-generateur-design.md`](2026-12-22-phase-6-generateur-design.md).
Spécification de référence : `PROMPT_gestionnaire_mdp.md` §3.1 (sécurité au quotidien, réglages),
§5.2 (bouton rouge), §5.4–5.5 (mise en page, style), §5.6 (raccourcis).

## Intention

Donner à Cipher ses Réglages façon macOS, le choix de l'apparence demandé par le propriétaire
(thème, fond, style de fenêtre, couleur d'accent), les raccourcis clavier de la spec, et une
interface prête à être traduite. Traiter d'abord les deux décisions du propriétaire après la
phase 6.

- **Objectifs** :
  - suivis de la phase 6 : utiliser le générateur repousse le verrouillage automatique ; une
    adresse contenant un identifiant (`utilisateur:mdp@site`) affiche un avertissement ;
  - bouton Réglages (bas de la barre latérale) et `Ctrl/Cmd+,` ;
  - sections **Général**, **Sécurité**, **Apparence**, **Coffre**, **Raccourcis**, **À propos** ;
  - raccourcis de la spec ;
  - infrastructure i18n (français seul livré).
- **Non-objectifs** : traduction anglaise (« anglais plus tard ») ; import/export (phase 8) ;
  restauration d'un coffre abîmé, feuille au-dessus de la barre de titre, focus après suppression
  (phase 9) ; `SECURITY.md` (phase 10).
- **Anti-objectifs** : réglage appliqué sans être enregistré, ou enregistré sans être appliqué ;
  éclair de thème clair au démarrage quand le thème choisi est sombre ; couleur d'accent ou fond qui
  rend un texte illisible (contraste < 4,5:1) ; raccourci qui vole une saisie dans un champ texte ;
  `Ctrl+C` qui copie le mot de passe alors que l'utilisateur copie du texte sélectionné ; fond
  téléchargé ou image distante ; dégradés violets « IA générique ».

## Décisions

| Sujet | Décision |
|---|---|
| Activité du générateur | `generate_password` et `copy_generated` passent par `call(…, Activity::Touch, …)` : ils repoussent le verrouillage automatique quand le coffre est ouvert (sans erreur s'il est verrouillé) |
| Adresse avec identifiant | détection côté front (`URL.username`/`password`) et côté Rust (`url::Url`) ; avertissement « Cette adresse contient un identifiant ou un mot de passe… » dans le détail et dans la feuille de saisie ; « Ouvrir » demande une confirmation ; l'enregistrement reste possible |
| Place des Réglages | panneau plein cadre **dans la fenêtre** (barre latérale des sections à gauche, contenu à droite), ouvert par-dessus l'interface ; pas de seconde fenêtre Tauri (capabilities et verrouillage plus simples) ; Échap ou « Terminé » ferme ; fermé au verrouillage |
| Stockage | `preferences.json` (Rust) étendu ; commandes `get_preferences` / `update_preferences` (validation et bornes en Rust, écriture atomique) ; le front ne lit jamais le fichier |
| Application | chaque réglage s'applique immédiatement (thème, accent, fond, délais) ; le style de fenêtre garde le bandeau « Redémarrer pour appliquer » de la phase 2 ; le raccourci temporaire `Ctrl+Alt+Maj+W` est retiré |
| Thème | `Système` (défaut) / `Clair` / `Sombre` : attribut `data-theme` sur `<html>`, `tokens.css` passe de `@media (prefers-color-scheme)` seul à `[data-theme]` + repli système ; préférences lues avant le premier rendu (pas d'éclair) |
| Couleur d'accent | palette fixe de 7 couleurs (Bleu défaut `#0071E3`, foncé à la demande du propriétaire (était `#007AFF`/`#0A84FF`), Graphite, Vert, Orange, Rouge, Rose, Sarcelle), chacune avec valeur claire, sombre et couleur de texte dessus ; contraste ≥ 4,5:1 vérifié par un test |
| Fond | 6 fonds embarqués en CSS pur (aucune image) : Par défaut, Brume, Ardoise, Sable, Forêt, Aube ; teinte de la fenêtre et de la barre latérale, en clair et en sombre ; en style transparent, le fond devient une teinte translucide par-dessus l'effet système ; contraste texte ≥ 4,5:1 vérifié par un test ; aucun dégradé violet |
| Bouton rouge | réglage « Fermer la fenêtre » : **Quitter Cipher** (défaut) / **Masquer dans la zone de notification** ; dans les deux cas le coffre est verrouillé et le presse-papiers vidé ; icône de zone de notification (menu : Afficher Cipher, Verrouiller, Quitter) créée seulement si l'option est active |
| Verrouiller à la réduction | option (décochée par défaut) : réduire la fenêtre verrouille le coffre |
| Changement du mot de passe maître | section Sécurité : actuel, nouveau, confirmation, jauge zxcvbn (score ≥ 3), commande existante `change_master_password` ; message de succès ; erreurs génériques |
| Coffre | chemin du dossier affiché + bouton « Ouvrir le dossier » (Rust, `tauri-plugin-opener` `reveal_item_in_dir`, aucune permission JS) |
| À propos | nom, version (lue en Rust), licence MIT, lien « Code source sur GitHub » ouvert depuis Rust (URL fixe dans le code, jamais fournie par le JS) |
| Raccourcis | `Ctrl/Cmd+N` nouvelle entrée · `F` recherche · `L` verrouiller · `C` copier le mot de passe (seulement focus liste/détail sans texte sélectionné) · `B` copier l'utilisateur · `G` générateur · `,` réglages · `Suppr` corbeille (avec la confirmation existante en corbeille) · `Échap` fermer · flèches dans la liste ; `Cmd` sur macOS, `Ctrl` ailleurs, affichés selon l'OS ; aucun raccourci (sauf Échap) quand le focus est dans un champ texte ; aucun quand le coffre est verrouillé, sauf l'Entrée de l'écran de verrouillage |
| i18n | module `src/i18n` : `t` typé sur les clés de `fr.json`, langue courante `fr` ; tous les écrans passent par lui (plus d'import direct de `fr.json`) ; ajouter l'anglais = un fichier `en.json` + l'entrée dans la liste des langues ; pas de bibliothèque externe (le besoin est simple, aucune dépendance de plus) |

## Approches considérées

| Sujet | Retenu | Écarté | Pourquoi |
|---|---|---|---|
| Réglages | panneau dans la fenêtre | seconde fenêtre Tauri | une fenêtre de plus = capabilities, verrouillage, style transparent et animations à doubler pour peu de gain |
| Fonds | teintes et dégradés doux en CSS | images embarquées | aucun poids, contraste vérifiable par test, s'adapte au clair/sombre |
| i18n | petit module typé maison | `i18next` | besoin limité (une langue, pas de pluriels complexes) ; zéro dépendance, clés vérifiées par TypeScript |

## Sécurité

- Les préférences ne contiennent aucun secret ; le chemin du coffre n'est affiché que dans les
  Réglages.
- Le changement de mot de passe maître reste en Rust (phase 4) ; les champs sont vidés après envoi
  (succès ou échec) et à la fermeture des Réglages.
- Masquer dans la zone de notification verrouille toujours le coffre et vide le presse-papiers.
- Les liens (GitHub, dossier du coffre) sont ouverts par Rust avec des valeurs fixées en Rust.

## Laissé au constructeur

Valeurs exactes des fonds et des accents (sous contrainte de contraste et sans violet) ; icône de la
zone de notification (réutiliser l'icône de l'app) ; disposition fine des sections ; noms des
fonctions internes.
