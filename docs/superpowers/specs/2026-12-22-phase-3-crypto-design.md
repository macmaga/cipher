# Phase 3 — Cœur crypto : design

Date : 2026-12-22 · Statut : approuvé par délégation (nuit autonome autorisée par l'utilisateur le
2026-12-21 ; à relire au réveil) · Complète le prompt §4.2–4.3 et `2026-12-21-cipher-design.md`.

## Intention
Le cœur cryptographique du coffre, en Rust, sans UI ni commande Tauri : dériver la clé du mot de
passe maître, envelopper une clé de coffre aléatoire, chiffrer/déchiffrer le fichier, l'écrire de
façon atomique avec 3 sauvegardes. Tout est écrit tests d'abord.

- **Objectifs** : schéma du prompt §4.2 exact ; toutes les attaques simples sur le fichier
  (octet modifié, troncature, version inconnue, paramètres absurdes) donnent une erreur propre ;
  secrets effacés de la mémoire au mieux.
- **Non-objectifs** : commandes Tauri, session, verrouillage auto (phase 4) ; générateur (phase 6 —
  ses tests §4.3 y seront écrits) ; import/export (phase 8).
- **Anti-objectifs** : crypto maison ; message d'erreur qui distingue « mauvais mot de passe » de
  « fichier modifié » ; panique sur une entrée hostile ; secret dans un `Debug`/log.

## Décisions
- **Bibliothèques** (RustCrypto, maintenues) : `argon2` (Argon2id v0x13), `chacha20poly1305`
  (`XChaCha20Poly1305`), `getrandom`/`rand_core::OsRng` (aléatoire système), `zeroize`,
  `serde`/`serde_json`, `thiserror`, `uuid` (v4). Versions : les dernières stables au moment de
  l'ajout (`cargo add`). `secrecy` non utilisé : un type maison minimal `SecretText`
  (`Zeroizing<String>`, `Debug` masqué, serde transparent) suffit et évite le trait
  `SerializableSecret` — ce n'est pas de la crypto, juste un conteneur.
- **Format `vault.cipher` v1** (petit-boutiste) :
  `magic "CPHR" (4) | version u16 = 1 | kdf_id u8 = 1 (Argon2id) | m_cost_kib u32 | t_cost u32 |
  p_cost u32 | salt [16] | nonce_dek [24] | wrapped_dek [48 = 32 + tag 16] | nonce_data [24] |
  data chiffrées + tag 16 (reste du fichier)`.
  - En-tête = de `magic` à `salt` inclus (35 octets).
  - AAD de l'enveloppe DEK = en-tête. AAD des données = en-tête ‖ nonce_dek ‖ wrapped_dek :
    les données sont liées à cette DEK enveloppée précise.
  - Données = JSON de `VaultData` (sérialisé dans un tampon `Zeroizing<Vec<u8>>`).
- **Paramètres KDF** : défaut m = 65 536 Kio (64 Mio), t = 3, p = 4, stockés dans l'en-tête.
  À la lecture, bornes de sécurité contre un fichier piégé (déni de service) :
  8 Mio ≤ m ≤ 2 Gio, 1 ≤ t ≤ 20, 1 ≤ p ≤ 16 → sinon erreur générique. Les tests utilisent des
  paramètres réduits (`KdfParams::insecure_for_tests()`, m = 8 Mio, t = 1, p = 1) exposés
  uniquement sous `#[cfg(test)]`.
- **Clés** : DEK 32 octets aléatoires ; KEK = Argon2id(mot de passe, sel) 32 octets ; toutes deux
  en `Zeroizing<[u8; 32]>`. Changement de mot de passe = nouveau sel + nouvelle KEK + **nouvelle
  DEK** (décision de la nuit du 21/12 : avec la même DEK, une vieille copie du coffre + l'ancien
  mot de passe donneraient une clé qui ouvre tous les fichiers futurs ; les données sont de toute
  façon re-chiffrées à chaque sauvegarde, donc la rotation ne coûte rien). Limite : les
  sauvegardes `bak1..3` antérieures restent ouvrables avec l'ancien mot de passe jusqu'à leur
  rotation — à traiter en phase 4 (réécriture ou avertissement).
- **Le cœur garde la KEK en mémoire** (`Zeroizing`) tant que le coffre est ouvert, pour
  ré-envelopper la DEK avec un nonce neuf à chaque sauvegarde. La DEK en mémoire donnant déjà
  l'accès complet, cela n'ajoute pas d'exposition.
- **Nonces** : neufs (OsRng) à chaque sauvegarde, pour l'enveloppe comme pour les données.
- **Erreurs** : `VaultError::{ WrongPasswordOrCorrupted, UnsupportedVersion(u16), Io(std::io::Error) }`.
  Mauvais mot de passe, octet modifié, fichier tronqué/vide/magic faux, paramètres hors bornes
  ⇒ `WrongPasswordOrCorrupted` (message : « Mot de passe incorrect ou coffre endommagé »). Version
  inconnue ⇒ `UnsupportedVersion` (message : « Version de coffre non prise en charge ») — elle
  n'apprend rien à un attaquant et aide l'utilisateur qui ouvrirait un coffre d'une version plus
  récente. Aucun message ne contient de chemin ni de secret.
- **Modèle** : `VaultData { entries: Vec<Entry> }` ; `Entry { id: Uuid, title, favorite, tags,
  folder: Option<String>, created_at, updated_at (ms Unix, i64), deleted_at: Option<i64>
  (corbeille), kind: EntryKind }` ; `EntryKind` en enum étiqueté serde (`"type"`) :
  `Login { url, username, password: SecretText, notes, password_history: Vec<PasswordHistoryItem> }`,
  `SecureNote { text: SecretText }` — l'étiquette permet d'ajouter `Card` et `Totp` en V2 sans
  casser les fichiers existants. Historique : 5 derniers mots de passe maximum.
- **Stockage** : écriture dans `vault.cipher.tmp` (même dossier), `sync_all`, rotation
  `bak2→bak3`, `bak1→bak2`, `vault.cipher→bak1`, puis `rename(tmp → vault.cipher)`, puis
  `fsync` du dossier (Unix). Lecture : erreur `Io` si absent (la phase 4 distingue « pas de
  coffre » via `exists`).
- **Calibration** : un test `#[ignore]` mesure Argon2id aux paramètres par défaut ; le résultat
  sur la machine de l'utilisateur va dans le rapport de nuit, la décision d'ajuster vient de
  l'utilisateur.

## Approches considérées
- **Format binaire fixe + AAD (retenue)** : exactement le prompt, simple à valider octet par octet.
- Format JSON/CBOR auto-décrit : plus souple mais surface de parsing plus large avant
  authentification.
- Bibliothèque de coffre toute faite (ex. `age`) : solide, mais ne donne pas la clé enveloppée
  ni le format demandé.
