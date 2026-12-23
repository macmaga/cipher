# Remplissage dans le navigateur (version 0.2.0)

Date : 2026-12-23 · Statut : validé par le propriétaire le 2026-12-23

## But

Sur la page de connexion d'un site, Cipher propose les comptes enregistrés pour ce site et remplit
l'identifiant et le mot de passe en un clic, sans copier-coller.

Demande du propriétaire : « quand je vais sur un site ça me propose mes mdp directement et que ça le
remplisse à ma place », dans Chrome, Edge, Brave, Opera, Opera GX et Firefox.

- **Objectifs** : aucun passage par Internet ; le mot de passe maître ne se tape que dans Cipher ; un
  site ne reçoit jamais le mot de passe d'un autre.
- **Hors périmètre** : enregistrer un mot de passe tapé sur un site, remplir sans clic, générer un mot de
  passe dans la page, macOS et Linux, téléphone. À voir ensuite.
- **Ce serait un échec si** : une page pouvait obtenir un mot de passe sans clic voulu, ou si relier un
  navigateur demandait des réglages compliqués.

## Ce que voit l'utilisateur

1. **Réglages › Navigateurs** : « Remplir dans le navigateur », désactivé par défaut, avec l'aide pour
   installer l'extension et la liste des navigateurs reliés (nom, date, « Retirer »).
2. **Relier, une fois par navigateur** : l'extension affiche un code à 6 chiffres. Cipher, déverrouillé,
   affiche le même code et demande « Relier Chrome ? ».
3. **Sur un site** : un clic dans le champ de connexion ouvre un petit menu sous le champ.

```
  Identifiant  [                    ]
               ┌──────────────────────────────┐
               │ GitHub                       │
               │ jean.exemple                 │
               ├──────────────────────────────┤
               │ GitHub (travail)             │
               │ j.exemple@boulot.example     │
               └──────────────────────────────┘
```

4. **Un clic sur un compte** remplit les champs. Cipher n'envoie jamais le formulaire : l'utilisateur
   clique lui-même sur « Se connecter ». Si l'identifiant et le mot de passe sont sur deux pages, le menu
   revient sur la seconde.
5. **Coffre verrouillé ou Cipher fermé** : le menu dit « Cipher est verrouillé » et propose « Ouvrir
   Cipher ». Après le déverrouillage, on revient sur la page et on clique dans le champ.
6. **Bouton de l'extension**, dans la barre du navigateur : la même liste pour le site ouvert. Il sert
   aussi quand le menu refuse de s'afficher dans une page douteuse.
7. **Aucun compte pour ce site** : aucun menu, la page n'est pas gênée.

## Quel compte est proposé

- Même adresse exacte : `github.com` (et `www.github.com`, considérée comme la même). Un compte enregistré
  en `https` n'est jamais rempli sur une page `http`. Une adresse sans `https://` compte comme `https`.
- **Autre sous-domaine du même site** (enregistré `google.com`, page `accounts.google.com`) : le compte est
  montré avec la mention « enregistré pour google.com », mais pas rempli. Le choisir ouvre Cipher, qui
  demande : « Utiliser désormais ce compte sur accounts.google.com ? ». Oui remplace l'adresse de l'élément.
  Raison : une faille sur un sous-domaine secondaire suffirait sinon à voler le compte principal.
- Tout autre domaine : rien. Les éléments de la corbeille et les notes ne sont jamais proposés.
- Seule la page principale compte ; un formulaire placé dans un cadre (iframe) est ignoré. Quelques sites,
  dont celui d'Apple, ne seront donc pas remplis dans cette version.

## Approches

| Approche | Pour | Contre |
|---|---|---|
| **A. Extension + petit relais + canal local** (retenue) | Méthode prévue par les navigateurs, sans réseau ; le navigateur ne lance le relais que pour notre extension | Une extension à installer dans chaque navigateur |
| B. Extension + serveur local (`localhost`) | Plus simple à écrire | Ouvre un port que tout programme et toute page peuvent tenter de joindre ; contraire à « zéro réseau » |
| C. Sans extension : raccourci clavier qui tape à la place | Rien à installer | Ne connaît pas l'adresse du site, donc rien n'est proposé, et peut taper dans un faux site |

Pour le menu, l'étude de référence ([Marek Tóth](https://marektoth.com/blog/dom-based-extension-clickjacking/))
juge plus sûre une fenêtre séparée. Nous gardons le menu dans la page, car c'est la demande, avec les
protections ci-dessous ; le bouton de l'extension est la voie séparée.

## Fonctionnement

```
page ⇄ extension ⇄ cipher-bridge.exe ⇄ Cipher (coffre déverrouillé)
       navigateur   lancé par le        canal local de Windows,
                    navigateur          réservé à l'utilisateur
```

- **Extension** (`extension/`, TypeScript, Vite) : un seul code, deux paquets (Chromium et Firefox).
  Permissions : `nativeMessaging`, `storage` et l'accès aux pages, que le navigateur annonce par « lire et
  modifier vos données sur tous les sites ». Aucun appel réseau, aucun code chargé d'ailleurs.
- **Relais** `cipher-bridge.exe` : installé à côté de Cipher. Il transmet les messages, ne garde rien, ne
  lit pas le coffre et peut lancer Cipher.
- **Cipher** : décide de tout. Il refait lui-même le contrôle d'adresse au moment de remplir.
- **Enregistrement** : en activant l'option, Cipher écrit deux clés dans la partie utilisateur du registre
  (Chrome et Mozilla), sans droits d'administrateur. Il les retire à la désactivation et à la
  désinstallation, sans jamais toucher à celles d'autres logiciels. Edge et Brave lisent la clé de Chrome.
- **Demandes acceptées**, et rien d'autre : relier ; lister les comptes d'une adresse (titre, identifiant,
  adresse, jamais de mot de passe) ; remplir **un** compte ; ouvrir Cipher.
- Le coffre et son chiffrement ne changent pas.

## Règles de sécurité

1. **Un vrai clic** est exigé pour chaque remplissage (`isTrusted`).
2. **L'adresse vient du navigateur**, jamais de ce que dit la page.
3. **Menu protégé contre les pages piégées** : racine fermée, affiché au premier plan. Il se ferme et ne
   remplit rien si la page le rend transparent, le couvre ou affiche un autre élément au premier plan ;
   contrôle avant l'affichage et au moment du clic.
4. **Champs visibles seulement**, dans le même formulaire ; le mot de passe ne va que dans un champ de type
   mot de passe.
5. **Liaison** : jeton aléatoire de 32 octets par navigateur. Cipher n'en garde que l'empreinte ; « Retirer »
   l'annule aussitôt.
6. **Canal local** : réservé au compte Windows de l'utilisateur, connexions distantes refusées, propriétaire
   vérifié des deux côtés, taille des messages bornée.
7. **Dix remplissages par minute au plus**, pour qu'un jeton volé ne vide pas le coffre d'un coup.
8. **Verrouillé, Cipher ne dit rien**, pas même si un compte existe. Demander la liste ne repousse pas le
   verrouillage automatique ; remplir le repousse.
9. Ni mot de passe, ni adresse, ni identifiant dans les journaux et les erreurs.

**Limites, à écrire dans `SECURITY.md`** : un mot de passe rempli est lu par la page et peut l'être par une
autre extension malveillante ; il reste dans la mémoire du navigateur, que Cipher ne peut pas effacer ; un
logiciel malveillant sur l'ordinateur peut voler le jeton ; une faille du site lui-même, à son adresse
exacte, permet toujours de voler son mot de passe après un clic.

## Navigateurs

| Navigateur | Paquet | Ce qui est établi |
|---|---|---|
| Chrome | Chromium | **Essayé** (159) : la clé utilisateur suffit |
| Edge | Chromium | **Essayé** (159) : lit la clé de Chrome ; accepte les extensions du Chrome Web Store |
| Brave | Chromium | Utilise la clé de Chrome (code de KeePassXC) |
| Opera GX | Chromium | **Essayé** (142) : lit la clé utilisateur de Chrome |
| Opera | Chromium | Même famille que GX ; à essayer une fois installé |
| Firefox | Firefox | Clé Mozilla. Une extension doit être signée par Mozilla pour rester installée |

Installés sur l'ordinateur du propriétaire : Chrome, Edge et Opera GX. Brave, Opera et Firefox seront à
installer pour les essais, par le propriétaire ou avec son accord.

Si Opera ne lit pas la clé utilisateur, on revient vers le propriétaire avant de demander des droits
d'administrateur.

## Étapes

1. **Essai Opera GX** : fait le 2026-12-23, réussi (extension et relais minimaux, sans coffre, jetés).
2. **Cipher et relais** : demandes, liaison, Réglages › Navigateurs, tests d'abord.
3. **Extension Chromium**, essayée dans les cinq navigateurs en mode développeur.
4. **Firefox**.
5. **Audit, documentation, version 0.2.0.**

Arrêt et accord du propriétaire après chaque étape, sauf entre 1 et 2 si l'essai réussit.

**Comptes à créer par le propriétaire, plus tard** : Mozilla (signature, nécessaire pour un usage durable
dans Firefox) et Chrome Web Store (frais d'inscription uniques), pour une installation simple par tous.
D'ici là, l'extension s'installe à la main en mode développeur.

## Vérifications

- Rust : adresses (sous-domaine, faux site ressemblant, `http`, port, suffixes comme `co.uk`), jeton faux ou
  retiré, coffre verrouillé, message trop long ou abîmé, limite par minute.
- Extension : formulaires en une et deux pages, champs cachés, faux clics, menu transparent ou couvert.
- Pages de test locales et coffre de test seulement. Le mode de test a son propre canal : il ne peut pas
  joindre un vrai coffre.
- À la main : les six navigateurs.

## Laissé au constructeur

Noms des messages, bibliothèque du canal local, liste des suffixes de domaines (embarquée, hors ligne),
détection fine des champs, dessin du menu (couleurs de Cipher, clair et sombre).
