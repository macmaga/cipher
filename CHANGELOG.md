# Journal des versions

## 0.3.0 (en préparation)

### Nouveau

- Sous Windows, « Importer des mots de passe » (Réglages › Import et export) ouvre Chrome, Edge, Brave, Opera,
  Opera GX ou Firefox, montre comment exporter, puis trouve le fichier dans Téléchargements.
- Après un import, Cipher peut supprimer le fichier CSV, que tout le monde peut lire.

## 0.2.0

Cipher peut maintenant remplir vos mots de passe dans le navigateur, sous Windows.

**Avant d'installer :** Cipher n'est pas signé par un certificat payant. Windows affiche donc un
avertissement ; le [README](https://github.com/macmaga/cipher#installer) explique quoi faire. Installez
cette version par-dessus l'ancienne : le coffre est conservé.

**Sur Mac :** cette version n'est pas encore disponible, car elle n'a pas pu être essayée sur un Mac. Gardez la
[0.1.0](https://github.com/macmaga/cipher/releases/tag/v0.1.0) : la 0.2.0 n'y ajoute rien de nouveau.

### Nouveau

- Sur une page de connexion, Cipher propose vos comptes de ce site et remplit celui que vous choisissez.
- Pour Chrome, Edge, Brave, Opera, Opera GX et Firefox, avec une petite extension à installer une fois. Brave
  et Opera n'ont pas encore été essayés.
- L'option est désactivée au départ. Elle s'active dans Réglages › Navigateurs, qui explique l'installation.
- Tout se passe sur votre ordinateur : rien n'est envoyé sur Internet.

### Bon à savoir

- Un compte est rempli seulement à l'adresse exacte enregistrée. Pour une autre adresse du même site, Cipher
  demande d'abord votre accord.
- Cipher n'enregistre pas encore les mots de passe tapés sur un site, et n'envoie jamais le formulaire.
- Les formulaires placés dans un cadre, comme chez Apple, ne sont pas remplis.
- Cipher ne propose rien quand un site demande un nouveau mot de passe, et ne remplit pas les codes
  de double authentification.
- Si rien n'apparaît sous le champ, utilisez l'icône de Cipher dans la barre du navigateur. Certains sites
  décrivent mal leur page de connexion : copiez alors le mot de passe depuis Cipher.
- Sous Linux, cette version n'apporte pas de nouveauté.
- Rien ne change dans le chiffrement ni dans le format du coffre.

## 0.1.0

Première version.

**Avant d'installer :** Cipher n'est pas signé par un certificat payant. Windows et macOS affichent donc un
avertissement ; le [README](https://github.com/macmaga/cipher#installer) explique quoi faire. Les
versions pour macOS et Linux n'ont pas encore été testées à la main.

### Contenu

- Coffre chiffré sur votre ordinateur, protégé par un mot de passe maître. Aucun compte, rien n'est
  envoyé sur Internet.
- Identifiants et notes sécurisées, favoris, étiquettes, recherche, corbeille.
- Verrouillage automatique, à la mise en veille et, au choix, à la réduction de la fenêtre.
- Copie des mots de passe avec effacement automatique du presse-papiers.
- Générateur de mots de passe et de phrases de passe, testeur de robustesse.
- Clé de récupération, à garder sur papier, si vous oubliez le mot de passe maître.
- Trois sauvegardes automatiques, sauvegarde chiffrée à exporter et à rouvrir ailleurs.
- Import depuis Chrome, Firefox et Bitwarden (CSV).
- Thèmes clair et sombre, couleurs, fenêtre transparente ou opaque, raccourcis clavier.

### Bon à savoir

- Sans mot de passe maître ni clé de récupération, un coffre est perdu : personne ne peut le rouvrir.
- Il n'y a pas de mise à jour automatique : les nouvelles versions se téléchargent sur GitHub.
- L'interface est en français. La liste de mots des phrases de passe est en anglais.
