# Phase 8 : import et export

Référence : `PROMPT_gestionnaire_mdp.md`, « Import / export ». Statut : à valider par le propriétaire.

## But

Changer d'ordinateur ou de gestionnaire sans perdre ses données, et sans laisser de mots de passe en
clair par surprise.

Hors périmètre : import de formats propriétaires (1Password, KeePass), sauvegarde automatique,
synchronisation, import des cartes et identités de Bitwarden (absentes de son CSV).

## Ce que voit l'utilisateur

Nouvelle section **Réglages › Import et export**, plus un bouton sur l'écran de bienvenue.

1. **Exporter une sauvegarde chiffrée** : choisir l'emplacement, terminé. Le fichier `.cipher`
   s'ouvre avec le mot de passe maître **du moment de l'export** (ou la clé de récupération d'alors).
   Un changement ultérieur ne modifie pas les fichiers déjà exportés : l'écran le dit.
2. **Importer une sauvegarde chiffrée** : choisir le fichier, saisir **son** mot de passe. Les éléments
   absents du coffre sont ajoutés ; un élément déjà présent (même identifiant) n'est jamais remplacé.
3. **« J'ai déjà une sauvegarde »** à la première ouverture : le fichier devient le coffre, avec son
   mot de passe. Proposé seulement s'il n'y a ni coffre ni `.bak`.
4. **Importer un CSV** de Chrome, Firefox ou Bitwarden. Cipher reconnaît la source aux colonnes et
   montre un résumé **avant** d'écrire : source, nombre d'éléments, doublons, lignes ignorées. Ensuite,
   un avertissement demande de supprimer le CSV, avec un bouton pour ouvrir son dossier. Cipher ne
   supprime pas le fichier lui-même.
5. **Exporter en CSV (en clair)** : avertissement, case « Je comprends », ressaisie du mot de passe
   maître, puis seconde confirmation avant le choix du fichier.

## Règles

- **Doublon CSV** : même site, même utilisateur et même mot de passe qu'un élément hors corbeille ⇒
  ignoré. Si le mot de passe diffère, l'élément est ajouté : rien n'est écrasé.
- **Rien n'est perdu en silence** : le code TOTP et les champs personnalisés de Bitwarden, sans
  équivalent dans Cipher, sont ajoutés aux notes. Les lignes illisibles sont comptées avec leur numéro.
- Un import est tout ou rien : une seule écriture atomique, avec les `.bak` habituels.
- Le CSV exporté suit les colonnes de Bitwarden, donc Cipher sait le relire. La corbeille,
  l'historique et les étiquettes n'y sont pas : seule la sauvegarde chiffrée contient tout.
- Un tableur peut interpréter une valeur commençant par `=` : on ne la modifie pas (cela casserait le
  mot de passe), l'avertissement déconseille d'ouvrir le CSV dans un tableur.
- Limites : fichier de 20 Mo et 20 000 lignes au plus ; UTF-8, avec ou sans BOM.

## Sécurité

- Choix du fichier, lecture et écriture **en Rust** (`tauri-plugin-dialog`, sans permission pour le
  JS). Le front ne reçoit ni chemin complet ni secret : nom du fichier, compteurs et numéros de ligne.
- Le contenu lu est gardé dans des tampons effacés après usage ; l'import en attente de confirmation
  vit dans la session et disparaît à l'annulation ou au verrouillage.
- La fenêtre de choix n'est jamais ouverte en tenant le verrou de la session. Si le coffre se
  verrouille entre-temps, l'opération échoue proprement.
- Mot de passe ressaisi pour le CSV, ou mot de passe d'une sauvegarde : ralentis comme le
  déverrouillage. Mauvais mot de passe et fichier altéré donnent la même erreur.
- Le chiffrement et le format du coffre ne changent pas : la sauvegarde est un coffre ordinaire,
  chiffré avec un nonce neuf.
- Exporter sur le coffre ouvert ou l'un de ses `.bak` est refusé.

## Approches envisagées

- **Import de sauvegarde** : *fusionner* (retenu, ne détruit rien) ou *remplacer le coffre* (plus
  simple, mais une erreur de fichier ferait perdre les ajouts récents).
- **Mot de passe de la sauvegarde** : *celui du coffre* (retenu, conforme à « même format que le
  coffre », rien de plus à retenir) ou *un mot de passe dédié* (utile pour partager, risque d'oubli).
- **CSV** : crate `csv` (retenue) ; pas d'analyseur maison, à cause des guillemets et retours à la ligne.

Nouvelles dépendances : `csv`, `tauri-plugin-dialog`.

## Tests

Rust, test d'abord : aller-retour de la sauvegarde ; mauvais mot de passe et octet modifié ; fusion sans
écrasement ; coffre intact après un échec ; CSV des trois sources, guillemets, retours à la ligne, BOM,
colonnes déplacées, lignes abîmées, doublons, TOTP dans les notes ; aller-retour CSV ; CSV refusé sans le
bon mot de passe ; import en attente effacé au verrouillage. Front : les cinq parcours, dont la double
confirmation. Puis essai dans la vraie fenêtre du mode de test, avec de fausses données.
