# Cipher

Cipher est un gestionnaire de mots de passe pour ordinateur, **hors ligne**. Vos mots de passe restent
chez vous, dans un coffre chiffré qu'ouvre un seul mot de passe : le mot de passe maître. Pas de compte,
pas de synchronisation, rien n'est envoyé sur Internet. Sous Windows, il peut aussi remplir vos mots de
passe dans le navigateur.

![Le coffre, avec des données d'exemple](docs/images/coffre.png)

> **Mot de passe maître et clé de récupération perdus = mots de passe perdus.** Personne ne peut rouvrir
> votre coffre à votre place, pas même l'auteur de Cipher.

## Installer

Téléchargez la dernière version sur la [page des versions](https://github.com/macmaga/cipher/releases/latest).

| Système                        | Fichier                                        | État                       |
| ------------------------------ | ---------------------------------------------- | -------------------------- |
| Windows 10 et 11               | `Cipher_…_x64-setup.exe` (conseillé) ou `.msi` | Testé sous Windows 11      |
| macOS (Intel et Apple Silicon) | `Cipher_0.1.0_universal.dmg`, voir plus bas    | Pas encore testé à la main |
| Linux                          | `.AppImage`, ou `.deb` pour Debian et Ubuntu   | Pas encore testé à la main |

**Sur Mac**, la version à installer reste la
[0.1.0](https://github.com/macmaga/cipher/releases/tag/v0.1.0). La 0.2.0 n'y ajoute rien de nouveau ; elle
viendra quand elle aura pu être fabriquée et essayée sur un Mac.

Cipher n'est pas signé par un certificat payant : votre système affiche un avertissement au premier
lancement. Ne continuez que si le fichier vient bien d'une des pages ci-dessus.

- **Windows :** « Windows a protégé votre ordinateur » → **Informations complémentaires** →
  **Exécuter quand même**.
- **macOS :** glissez Cipher dans Applications et essayez de l'ouvrir. Allez ensuite dans **Réglages
  Système** › **Confidentialité et sécurité**, puis cliquez sur **Ouvrir quand même**.
- **Linux (AppImage) :** autorisez l'exécution avec `chmod +x Cipher_*.AppImage`, puis ouvrez le fichier.

Sous Windows, si le composant WebView2 de Microsoft manque (rare), l'installateur le télécharge chez
Microsoft.

<details>
<summary>Vérifier le fichier téléchargé</summary>

Calculez son empreinte et comparez-la à celle du fichier `SHA256SUMS.txt` de la même version :

```sh
certutil -hashfile Cipher_0.2.0_x64-setup.exe SHA256   # Windows
shasum -a 256 Cipher_0.1.0_universal.dmg               # macOS
sha256sum Cipher_0.2.0_amd64.AppImage                  # Linux
```

</details>

## Premiers pas

1. Créez votre coffre avec un mot de passe maître long, que vous n'utilisez nulle part ailleurs. Une
   phrase de cinq mots tirés au hasard convient bien.
2. Notez la **clé de récupération** sur papier et rangez-la loin de l'ordinateur.
3. Ajoutez vos identifiants, ou importez-les de Chrome, Firefox ou Bitwarden (Réglages › Import et
   export). Supprimez ensuite le fichier CSV : tout le monde peut le lire.
4. Exportez de temps en temps une **sauvegarde chiffrée** sur une clé USB (Réglages › Import et export).

## Remplir dans le navigateur (Windows)

Sur une page de connexion, un clic dans le champ propose vos comptes de ce site. Un clic sur un compte le
remplit. Cipher doit être ouvert et déverrouillé, et n'envoie jamais le formulaire à votre place.

1. Dans Cipher, ouvrez Réglages › **Navigateurs** et activez « Remplir dans le navigateur ».
2. Installez l'extension :
   - **Chrome, Edge, Brave, Opera, Opera GX :** ouvrez la page des extensions, activez le « Mode
     développeur » (et laissez-le activé), puis « Charger l'extension non empaquetée » et choisissez le
     dossier que montre Cipher.
   - **Firefox (140 ou plus récent) :** téléchargez le fichier `.xpi` de la même version sur la
     [page des versions](https://github.com/macmaga/cipher/releases/latest), puis « Extensions et thèmes »
     › roue dentée › « Installer un module depuis un fichier… ». Firefox annonce que l'extension utilise
     votre activité de navigation : c'est l'adresse de la page de connexion, donnée à Cipher sur votre
     ordinateur, jamais sur Internet.
3. Cliquez sur l'icône de Cipher dans le navigateur (au besoin, dans le menu en forme de pièce de puzzle),
   puis sur **Relier à Cipher**. Vérifiez que le code est
   le même des deux côtés et acceptez.

L'extension est essayée avec Chrome, Edge, Opera GX et Firefox. Brave et Opera devraient marcher de la même
façon, mais n'ont pas encore été essayés. Un formulaire placé dans un cadre, comme chez Apple, n'est pas
rempli. Si rien n'apparaît sous le champ, par exemple quand la connexion s'ouvre dans une fenêtre au milieu de
la page, utilisez l'icône de Cipher dans la barre du navigateur. Les protections et leurs limites sont expliquées dans [docs/SECURITY.md](docs/SECURITY.md).

Après une mise à jour de Cipher, relancez le navigateur. Dans Firefox, installez aussi le nouveau fichier
`.xpi`.

## Fonctionnalités

- Coffre chiffré localement, mot de passe maître, verrouillage automatique.
- Copie du nom d'utilisateur et du mot de passe sans les afficher, avec effacement automatique du
  presse-papiers (30 s par défaut, seulement si son contenu n'a pas changé).
- Ouverture du site de l'entrée dans le navigateur et, sous Windows, remplissage des mots de passe sur les
  pages de connexion.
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

| Générateur                                                 | Thème sombre                                   |
| ---------------------------------------------------------- | ---------------------------------------------- |
| ![Générateur de mots de passe](docs/images/generateur.png) | ![Thème sombre](docs/images/coffre-sombre.png) |

## Où est le coffre ?

| Système | Dossier                                            |
| ------- | -------------------------------------------------- |
| Windows | `%APPDATA%\com.macmaga.cipher`                     |
| macOS   | `~/Library/Application Support/com.macmaga.cipher` |
| Linux   | `~/.local/share/com.macmaga.cipher`                |

Le coffre est le fichier `vault.cipher`. Les trois sauvegardes automatiques sont à côté : elles ne
protègent pas d'une panne du disque, contrairement à une sauvegarde exportée ailleurs.

**Désinstaller** Cipher garde le coffre. Sous Windows, la case « Supprimer aussi le coffre et tous ses
mots de passe » l'efface définitivement. Retirez aussi l'extension du navigateur. Avec la version `.msi`,
désactivez d'abord « Remplir dans le navigateur » : sinon, deux petites entrées inutiles, sans mot de passe,
restent dans Windows.

**Mettre à jour :** installez la nouvelle version par-dessus l'ancienne. Le coffre est conservé.

## Sécurité

- Le coffre est chiffré avec XChaCha20-Poly1305. La clé est tirée du mot de passe maître avec Argon2id.
- Le mot de passe maître n'est jamais enregistré.
- Cipher ne protège pas un ordinateur déjà infecté par un logiciel malveillant.
- Cipher n'a pas été vérifié par une société de sécurité indépendante.

Tout est expliqué dans [docs/SECURITY.md](docs/SECURITY.md), avec la façon de signaler une faille.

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

[MIT](LICENSE). Les licences des bibliothèques utilisées sont dans
[THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).

## Crédits

- Phrases de passe : [EFF large wordlist](https://www.eff.org/dice) de l'Electronic Frontier Foundation,
  sous licence [CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/).
- Police : [Inter](https://rsms.me/inter/). Icônes : [Lucide](https://lucide.dev/).
- Domaines des sites : [Public Suffix List](https://publicsuffix.org/) de Mozilla, sous licence
  [MPL 2.0](https://mozilla.org/MPL/2.0/).
- Application : [Tauri](https://tauri.app/). Chiffrement : [RustCrypto](https://github.com/RustCrypto).
