# Réinitialisation du mot de passe maître : clé de récupération + email

Demande du propriétaire (2026-12-22), à faire avant la phase 8, sur la branche `recuperation-coffre`.
Choix du propriétaire : **clé + email**.

## But

Retrouver l'accès à ses données après l'oubli du mot de passe maître, sans jamais créer de porte
d'entrée : l'email seul n'ouvre rien, et le mot de passe maître n'est ni stocké ni envoyé.

## Ce que chaque élément protège

- **Clé de récupération** : la seule protection cryptographique. 160 bits aléatoires, créés en Rust.
- **Email** : étape de confirmation dans l'app, **pas** une protection du coffre. Quelqu'un qui a le
  fichier et la clé peut le déchiffrer sans Cipher. À dire clairement dans `docs/SECURITY.md`.

## Partie A — clé de récupération (hors ligne)

### Format du coffre v2

```
en-tête (35 o, version=2) | nonce_dek 24 | dek_enveloppée 48
| rec_params 12 | rec_sel 16 | rec_nonce 24 | rec_dek_enveloppée 48
| nonce_data 24 | données chiffrées
```

- La DEK est enveloppée deux fois : par la clé issue du mot de passe et par celle issue de la clé de
  récupération (Argon2id, sel et paramètres propres). AAD du second bloc : `en-tête ‖ rec_params ‖
  rec_sel`. AAD des données : tout ce qui précède `nonce_data`.
- Sans clé de récupération, le fichier reste en **v1**. Les coffres v1 restent lisibles.
- Le bloc de récupération est recopié tel quel à chaque sauvegarde (même DEK, même texte chiffré).
  Le nonce des données et celui de la DEK restent neufs à chaque sauvegarde.
- **Tout nouveau mot de passe maître désactive la clé** et l'app en propose aussitôt une autre : la DEK change, et
  envelopper la nouvelle DEK avec l'ancienne clé obligerait à stocker cette clé. Une ancienne clé et un ancien fichier n'ouvrent
  donc jamais un fichier plus récent. Remplacer la clé change aussi la DEK.

### Clé affichée

32 caractères en base32 de Crockford, 8 groupes de 4 (`ABCD-EFGH-…`). À la saisie : casse, espaces
et tirets ignorés ; `O`→`0`, `I`/`L`→`1`. Affichée une seule fois ; il faut retaper les deux derniers
groupes. Elle ne devient active qu'à cette confirmation.

### Parcours

1. **Création du coffre** : mot de passe, puis clé (obligatoire), puis email (partie B).
2. **« Mot de passe oublié ? »** (écran de verrouillage) : clé + nouveau mot de passe ⇒ données
   intactes, puis nouvelle clé. Même ralentissement que le déverrouillage après des échecs.
3. **Sans la clé** : avertissement, double confirmation (case à cocher et mot `EFFACER` à taper),
   puis coffre vide. L'ancien coffre et ses sauvegardes sont **déplacés** dans un dossier
   `archive-<date>`, pas effacés.
4. **Coffre existant** : Réglages › Sécurité, mot de passe maître redemandé.
5. Les sauvegardes `.bak` sont réécrites avec les nouvelles clés ; illisibles ⇒ supprimées.

## Partie B — email

### Ce qu'il faut (à créer par le propriétaire)

Un nom de domaine, un compte Resend (expéditeur `no-reply@<domaine>`) et un compte Cloudflare
(Worker). La clé Resend vit **uniquement** dans les secrets du Worker.

### Fonctionnement

1. L'app (Rust, HTTPS) envoie au serveur l'adresse et l'empreinte d'un secret tiré au hasard.
2. Le serveur envoie l'email : modèle unique, seuls le destinataire et le lien changent.
3. Le lien ouvre une page avec un bouton « Confirmer » (un antivirus qui visite le lien ne le
   consomme donc pas). Usage unique, 15 minutes.
4. L'app interroge le serveur avec son secret et passe à l'étape suivante. Le mot de passe et la
   clé se saisissent **dans l'app**, jamais sur la page web.

- Le serveur ne garde que des empreintes et une date d'expiration : ni adresse, ni coffre, ni clé.
- Limites par adresse IP et par destinataire, pour ne pas servir à envoyer du spam.
- La même mécanique vérifie l'adresse à la première connexion.
- L'adresse est gardée en local, hors du coffre (l'écran de verrouillage en a besoin) et affichée
  masquée (`m…@exemple.com`).
- La règle « zéro réseau » reçoit une exception unique : ce serveur, depuis Rust, à la demande.

### À trancher par le propriétaire avant la partie B

- **Serveur en panne ou domaine non renouvelé** : tranché le 2026-12-22, **clé seule après 24 h**.
  La première demande qui échoue date la panne (`outage_since` dans `email.json`, gardé après une
  fermeture). Un nouvel échec au moins 24 h plus tard autorise la clé seule pendant 15 minutes. Un
  envoi réussi, un déverrouillage ou une réinitialisation remet l'attente à zéro. La date suit
  l'horloge de l'ordinateur : l'avancer raccourcit l'attente, ce qui est accepté, car le lien n'est
  pas une protection du coffre. La clé reste toujours obligatoire.
- **Création sans Internet** : par défaut, l'email peut être ajouté plus tard ; la clé reste
  obligatoire.

### État (2026-12-22, branche `reinitialisation-email`)

Fait, avec un **faux envoi local** réservé au mode de test : saisie et vérification de l'adresse
(première connexion, bandeau, Réglages › Sécurité), lien de 15 minutes à usage unique, lien **et** clé
exigés en Rust, renvoi au plus toutes les 30 s, panne d'envoi. Sans service d'envoi (version finale
actuelle), rien n'est proposé ni exigé : la clé suffit, comme avant.

Reste à faire, une fois le domaine et les comptes choisis :

1. Le Worker : `POST /demandes` (adresse, but, empreinte de l'app), page du lien avec bouton
   « Confirmer », `POST /etat` (secret de l'app). Il ne garde que des empreintes et une date. Limites
   par adresse IP et par destinataire. Modèles des emails : ceux de `fake_mail.rs`.
2. Un `LinkService` HTTPS en Rust. **Ne pas** faire la requête en tenant le verrou de la session
   (comme aujourd'hui avec le faux service, instantané) : préparer, libérer, envoyer, appliquer.
3. Une seule adresse de serveur, fixée dans le code ; mettre à jour la règle « zéro réseau ».
4. Le `LinkService` doit répondre `EmailUnavailable` seulement si le serveur ne répond pas ou ne
   peut pas envoyer : c'est ce qui date une panne. Une limite de débit doit donner une autre erreur.

## Hors périmètre

Synchronisation, compte en ligne, envoi de la clé par email, impression ou export de la clé.

## Tests obligatoires (Rust, écrits d'abord)

Aller-retour v2 ; un octet modifié ou fichier tronqué ⇒ erreur ; mauvaise clé ⇒ erreur générique ;
v1 toujours lisible ; ancienne clé refusée après changement de mot de passe ou remplacement ;
données intactes après réinitialisation ; ancien mot de passe refusé ; sauvegardes réécrites ; la clé
n'apparaît ni dans le fichier ni dans `Debug`.
