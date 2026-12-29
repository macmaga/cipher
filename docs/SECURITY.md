# Sécurité de Cipher

Ce document dit contre quoi Cipher protège vos mots de passe, contre quoi il ne peut pas les
protéger, et comment signaler une faille.

Cipher n'a pas été vérifié par une société de sécurité indépendante. Un audit interne a été fait
avant la première version ([audit-2026-12-22.md](audit-2026-12-22.md)), puis un autre pour le remplissage
dans le navigateur ([audit-2026-12-24.md](audit-2026-12-24.md)).

## En bref

- Vos données restent sur votre ordinateur, dans un fichier chiffré. Cipher n'envoie rien sur
  Internet : ni compte, ni synchronisation, ni statistiques.
- Le mot de passe maître n'est jamais enregistré. **Sans lui et sans clé de récupération, personne ne
  peut rouvrir le coffre**, pas même l'auteur de Cipher.
- Cipher ne peut pas protéger un ordinateur déjà contrôlé par un logiciel malveillant.

## Ce que Cipher protège

| Situation | Protection |
| --- | --- |
| Quelqu'un vole ou copie le fichier du coffre | Il ne voit que des données chiffrées. Chaque essai de mot de passe lui coûte du temps et de la mémoire. |
| L'ordinateur est volé, éteint ou coffre verrouillé | Même protection. |
| Quelqu'un modifie le fichier du coffre | Cipher refuse de l'ouvrir, sans rien révéler. |
| Vous vous éloignez de l'écran | Le coffre se verrouille après un délai réglable (5 minutes par défaut) et à la mise en veille. |
| Un mot de passe reste dans le presse-papiers | Il est effacé après 30 secondes (réglable) et au verrouillage, et n'entre pas dans l'historique de Windows. |
| Un faux site imite un vrai | Le remplissage dans le navigateur ne propose rien : l'adresse n'est pas la même. |
| Le coffre est abîmé | Cipher garde trois sauvegardes automatiques, chiffrées de la même façon. |

## Ce que Cipher ne protège pas

- **Un logiciel malveillant sur l'ordinateur.** Il peut enregistrer ce que vous tapez, lire l'écran,
  le presse-papiers ou la mémoire pendant que le coffre est ouvert.
- **Un ordinateur laissé ouvert, coffre déverrouillé.** Verrouillez avec `Ctrl+L` (`⌘L` sur macOS).
- **Un mot de passe maître faible.** C'est la seule barrière d'un fichier volé. Une phrase de passe
  d'au moins cinq mots tirés au hasard est un bon choix. Le délai entre deux essais sur l'écran de
  verrouillage ne gêne pas quelqu'un qui a copié le fichier, et repart de zéro si Cipher est relancé.
- **Une clé de récupération mal rangée.** Avec le fichier du coffre, elle suffit à tout ouvrir, sans
  mot de passe. Gardez-la sur papier, loin de l'ordinateur.
- **Les fichiers exportés en clair (CSV).** Tout le monde peut les lire. Supprimez-les dès que possible.
  Cipher peut supprimer celui qu'il vient d'importer, mais une copie peut rester dans une sauvegarde ou un
  dossier synchronisé. Il ne lit jamais lui-même les mots de passe rangés par un navigateur.
  Ouvert dans un tableur, un texte qui commence par `=` peut aussi y être pris pour une formule.
- **Les captures d'écran et le partage d'écran**, qui montrent ce que Cipher affiche.

## Remplissage dans le navigateur

Cette option existe sous Windows et elle est **désactivée par défaut**. L'extension demande à Cipher les
comptes du site ouvert, par un canal interne à l'ordinateur : aucun port réseau, rien sur Internet.

Ce que Cipher garantit :

- **Un navigateur doit être relié** par vous, dans Cipher déverrouillé, avec le même code des deux côtés.
  « Retirer » le coupe aussitôt.
- **Un mot de passe part seulement après votre clic**, pour un seul compte. Cipher vérifie lui-même
  l'adresse : seule l'adresse exacte enregistrée est remplie. Pour une autre adresse du même site, il vous
  pose la question. Un compte enregistré en `https` n'est jamais rempli sur une page `http`.
- **Coffre verrouillé, rien ne sort**, pas même la liste des comptes.
- Le canal est réservé à votre compte Windows, et chaque navigateur relié est limité à dix remplissages par
  minute.
- Le menu se ferme si la page essaie de le cacher, de le modifier ou de le couvrir pour voler un clic. Dans
  le doute, utilisez le bouton de Cipher dans la barre du navigateur : la page ne peut pas y toucher.

Ce que Cipher ne peut pas garantir :

- **Une fois rempli, le mot de passe appartient à la page.** Le site le lit, comme si vous l'aviez tapé. Une
  autre extension du navigateur, si elle est malveillante, peut le lire aussi : gardez peu d'extensions.
- **Il reste dans la mémoire du navigateur**, que Cipher ne peut pas effacer.
- **Un site piraté**, à sa vraie adresse, peut voler le mot de passe que vous y remplissez.
- **Un logiciel malveillant sur l'ordinateur** peut voler l'autorisation du navigateur et demander des mots
  de passe tant que le coffre est ouvert. La limite de dix par minute le ralentit, sans l'arrêter.
- **L'extension voit les pages web** pour y trouver les champs de connexion. Le navigateur l'annonce par
  « lire et modifier vos données sur tous les sites ». Elle ne transmet que l'adresse du site, à Cipher
  seulement. Son code, lisible, est dans le dossier `extension`.
- Dans Firefox, l'extension détecte moins bien un menu couvert : ce navigateur ne dit pas ce qu'il affiche
  vraiment.

Si vous pensez qu'un navigateur est compromis, retirez-le dans Réglages › Navigateurs, puis changez les mots
de passe utilisés avec lui.

## Les anciennes copies

Changer de mot de passe maître ou de clé de récupération met à jour le coffre et ses trois sauvegardes
automatiques. Si un fichier résiste (ouvert par un autre programme), Cipher vous le dit et réessaie au
déverrouillage suivant.

Les copies que Cipher ne gère pas **s'ouvrent toujours avec l'ancien mot de passe ou l'ancienne clé** :
sauvegardes exportées, copies faites par un service en ligne ou un outil de sauvegarde, dossiers
`archive-…` et `damaged-…` placés à côté du coffre. Si votre ancien mot de passe est connu de quelqu'un,
supprimez ces copies et changez les mots de passe qu'elles contiennent.

Un fichier supprimé ou remplacé peut parfois être retrouvé sur le disque. Chiffrer le disque entier
(BitLocker, FileVault, LUKS) protège aussi contre cela.

## Ce qui n'est pas chiffré

À côté du coffre, un fichier contient vos réglages (thème, délais). Un autre contient le nom des navigateurs
reliés, la date et une empreinte qui ne permet pas de retrouver leur autorisation. Le coffre lui-même laisse voir sa
taille, ses réglages de chiffrement et s'il a une clé de récupération, jamais un titre ni une adresse.

Une personne qui peut écrire dans ce dossier peut supprimer le coffre, ou le remplacer par une version
plus ancienne : Cipher ne peut pas s'en apercevoir. Exportez une sauvegarde de temps en temps.

Sur macOS et Linux, ces fichiers sont réservés à votre compte. Sous Windows, c'est le cas du dossier de
données de chaque utilisateur.

## En mémoire

Pour afficher vos données, Cipher doit les déchiffrer en mémoire. Au verrouillage, le programme
principal efface les clés, les mots de passe et les notes. Il reste des limites :

- **La partie web de l'interface** (le moteur de Windows, macOS ou Linux) reçoit ce qui est tapé ou
  affiché. Cipher l'oublie au verrouillage, mais ne peut pas forcer l'effacement : des traces peuvent
  rester jusqu'à la fermeture de Cipher.
- **Des copies de passage** (échanges avec l'interface ou le navigateur, lecture d'un coffre ou d'un CSV,
  presse-papiers) sont libérées sans effacement garanti.
- **Les titres, adresses et noms d'utilisateur** sont libérés au verrouillage, mais pas effacés.
- **Le système** peut écrire la mémoire sur le disque : veille prolongée, fichier d'échange, rapport
  d'erreur. Le chiffrement du disque protège aussi ces fichiers.

Pour effacer le plus possible, quittez Cipher au lieu de seulement le verrouiller.

## Presse-papiers

Cipher demande aux systèmes de ne pas garder ses copies dans leur historique. Windows respecte cette
demande ; sous Linux et macOS, cela dépend du programme qui gère l'historique. Pendant le délai, tout
programme ouvert peut lire le presse-papiers.

## Comment le coffre est chiffré

- **Clé tirée du mot de passe :** Argon2id, sel aléatoire de 16 octets, au moins 64 Mio de mémoire et
  3 passes, augmentés si l'ordinateur est rapide.
- **Données :** XChaCha20-Poly1305, avec une clé aléatoire de 32 octets. Cette clé est elle-même
  chiffrée par celle du mot de passe et, s'il y en a une, par celle de la clé de récupération
  (160 bits aléatoires).
- **À chaque enregistrement :** nouveaux nombres uniques (nonces), en-tête vérifié avec les données,
  écriture complète avant de remplacer l'ancien fichier.
- **À chaque changement de mot de passe ou de clé de récupération :** nouvelle clé de données.
- Ces fonctions viennent de bibliothèques reconnues (RustCrypto). Cipher n'invente aucun chiffrement.

Le format exact est décrit au début de `src-tauri/src/format.rs`.

## L'application

- La fenêtre n'affiche que les pages de Cipher, sans rien charger d'Internet. Elle ne peut appeler
  qu'une liste fermée de commandes.
- Les fichiers sont lus et écrits par le programme principal, jamais par l'interface.
- « Ouvrir le site » n'accepte que les adresses `http` et `https`, et les ouvre dans votre navigateur.
- Le moteur web vient du système. Gardez votre système à jour.

## Signaler une faille

Ne l'écrivez pas dans une « issue » publique. Sur la page GitHub du projet, ouvrez l'onglet
**Security**, puis **Report a vulnerability** : le message reste privé.

Indiquez la version de Cipher, votre système et les étapes pour reproduire le problème. N'envoyez jamais
votre coffre, votre mot de passe maître ni votre clé de récupération.
