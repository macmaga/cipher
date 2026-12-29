# Import guidé depuis les navigateurs (version 0.3.0)

Demandé et approuvé par le propriétaire le 2026-12-29. Windows seulement au départ.

## But

Un bouton pour importer ses mots de passe de Chrome, Edge, Brave, Opera, Opera GX ou Firefox, sans avoir à
chercher où les exporter ni à oublier le fichier en clair.

## Ce que Cipher ne fait pas

Il ne lit jamais les mots de passe enregistrés par un navigateur dans ses propres fichiers : c'est la
méthode des logiciels voleurs, les navigateurs s'en protègent et les antivirus la bloquent. L'export est
toujours fait par la personne, dans son navigateur, avec la confirmation demandée par celui-ci.

## Parcours (Réglages › Import et export)

1. Cipher montre un bouton par navigateur installé.
2. Un clic ouvre le navigateur. Firefox s'ouvre sur ses mots de passe. Les autres refusent d'ouvrir leurs
   pages internes de l'extérieur : Cipher copie l'adresse, la personne la colle.
3. Les étapes à suivre restent affichées. La personne exporte et confirme.
4. Cipher repère le nouveau fichier dans Téléchargements et dit ce qu'il ajouterait. Sinon,
   « Choisir un fichier CSV… » reste là.
5. « Importer » écrit dans le coffre.
6. « Supprimer le fichier » l'efface pour de bon, après confirmation.

## Adresses (essayées le 2026-12-29, profils vides)

| Navigateur        | Ouverture                               |
| ----------------- | --------------------------------------- |
| Chrome            | `chrome://password-manager/settings`    |
| Edge              | `edge://settings/autofill/passwords`    |
| Opera et Opera GX | `opera://password-manager/settings`     |
| Brave             | `brave://password-manager/settings`, d'après son site ; pas essayé |
| Firefox           | `about:logins`, ouvert directement      |

## Règles

- Programme : seulement un des six, trouvé dans le registre de Windows ; le front envoie un nom, jamais un
  chemin ni une adresse.
- Téléchargements : lu seulement après un clic sur un navigateur, 15 minutes au plus, jusqu'au fichier
  trouvé, à l'annulation ou au verrouillage. Seuls comptent les `.csv` apparus ou modifiés depuis ce clic, du format de ce
  navigateur, et dont la taille et la date n'ont pas bougé entre deux regards (fichier fini d'écrire).
- Ces regards ne repoussent pas le verrouillage automatique.
- Rien n'est importé ni supprimé sans un clic. Le fichier supprimé est exactement celui qui a été lu : même
  contenu, sinon refus. Si des lignes étaient illisibles, la confirmation le dit.
- Le front ne reçoit que le nom du fichier, des nombres et des numéros de ligne, comme avant.
- Aucun réseau, aucune nouvelle permission de module Tauri.

## Autres solutions écartées

- Lire les fichiers des navigateurs : voir plus haut.
- Ouvrir la page par l'extension : elle devrait avoir plus de droits, et n'est pas installée par tous.
- Surveiller Téléchargements en permanence : inutile et indiscret.
