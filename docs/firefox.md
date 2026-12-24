# Publier l'extension pour Firefox

Firefox n'installe durablement qu'une extension **signée par Mozilla**. La signature est gratuite, mais elle
demande un compte Mozilla : une personne doit donc la faire, à chaque nouvelle version de Cipher.

## Une seule fois

1. Sur [addons.mozilla.org](https://addons.mozilla.org/), cliquez sur « Connexion », puis créez un compte Mozilla.
2. Dans les réglages du compte Mozilla, activez la double authentification.
3. Dans votre profil, choisissez un nom public : il peut être vu par tout le monde.

## À chaque version

Attendez la fin de tous les essais, une fois le tag de la version créé : Mozilla n'accepte un numéro de version
qu'une seule fois, même si vous le supprimez.

1. Sur GitHub, ouvrez la fabrication « Release » de la version et téléchargez `extension-firefox`. C'est un
   fichier `.zip`, à garder tel quel.
2. Sur addons.mozilla.org, ouvrez l'espace développeur, puis « Soumettre un nouveau module ». Choisissez de
   le distribuer **vous-même** (« On your own »), puis envoyez le `.zip`. Attendez la fin du contrôle
   automatique et gardez « Firefox » comme seule plateforme.
3. Mozilla demande si le code a été transformé par un outil : répondez oui. Envoyez le code source, à
   télécharger à l'adresse `https://github.com/macmaga/cipher/archive/refs/tags/vx.y.z.zip`, et les lignes
   ci-dessous.
4. Attendez l'email de Mozilla : la signature peut prendre jusqu'à 24 heures, parfois plus. Téléchargez
   ensuite le fichier signé (`.xpi`) depuis la page de la version et renommez-le
   `cipher-firefox-x.y.z.xpi`.
5. Ajoutez-le au brouillon de la version sur GitHub, avant de la publier.

Pour Mozilla :

```text
Source code: https://github.com/macmaga/cipher (folder "extension"), at the tag of this version.
Build (made on Windows, GitHub runner "windows-latest"): Node.js LTS and pnpm 12, lock file included, then "pnpm install --frozen-lockfile" and "pnpm ext:build".
Result: extension/dist/firefox. The code is bundled by Vite, not minified.
The extension only talks to the Cipher desktop program (native messaging). It makes no network request.
```

Le manifeste déclare « activité de navigation » (`browsingActivity`), car l'adresse de la page de connexion est
donnée à Cipher. Pour Mozilla, un programme de l'ordinateur est en dehors du navigateur, même sans Internet.

L'identifiant `cipher@macmaga` est lié au compte qui signe la première version : gardez ce compte. Une
extension installée depuis un fichier ne se met pas à jour toute seule.
