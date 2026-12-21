# Phase 4 — Session et commandes Tauri : design

Date : 2026-12-22 · Statut : approuvé par le propriétaire (« Oui, valide »)

Complète [`2026-12-21-cipher-design.md`](2026-12-21-cipher-design.md) et
[`2026-12-22-phase-3-crypto-design.md`](2026-12-22-phase-3-crypto-design.md). Spécification de
référence : `PROMPT_gestionnaire_mdp.md` §3.1 (déverrouillage, actions, sécurité au quotidien), §4, §6.

## Intention

Brancher le cœur crypto de la phase 3 sur Tauri : un état de session en Rust (verrouillé /
déverrouillé), les commandes minimales dont les écrans de la phase 5 auront besoin, le
verrouillage automatique, et le module typé `src/lib/api.ts`. Pas d'écran dans cette phase.

- **Objectifs** : Rust seul maître du coffre et du verrouillage ; le front ne reçoit que ce
  qui est affiché ; chaque modification enregistrée immédiatement ; commandes testées sans Tauri.
- **Non-objectifs** : écrans (phase 5), presse-papiers et générateur (phase 6), réglage du délai
  et « verrouiller à la réduction » (phase 7), import/export (phase 8).
- **Anti-objectifs** : secret dans un DTO de liste ; minuteur de verrouillage côté JS ; écriture
  d'un coffre par-dessus un coffre existant ; UI bloquée pendant Argon2.

## Décisions du propriétaire

1. **Argon2 calibré par machine** à la création du coffre et au changement de mot de passe :
   cible 0,5–1 s, jamais en dessous des défauts (m = 64 Mio, t = 3, p = 4).
2. **Anciennes sauvegardes réécrites** avec le nouveau mot de passe après un changement de mot
   de passe maître.
3. Conception validée telle que proposée (verrouillage par Rust, attente croissante, DTO sans
   secret, liste de commandes, création refusée si un coffre existe, 8 caractères minimum côté
   Rust, instance unique, ACL des commandes, types TypeScript recopiés à la main).

## Approches considérées

| Sujet | Retenu | Écarté | Pourquoi |
|---|---|---|---|
| Verrouillage auto | Minuteur Rust + « activité » signalée par le front (au plus toutes les 30 s) | Minuteur JS qui appelle `lock` | Si le webview se fige ou est compromis, le coffre doit quand même se verrouiller |
| Mise en veille | Saut d'horloge murale > 60 s entre deux tics de 5 s | Événements d'alimentation Win32 / IOKit | Identique sur toutes les plateformes, sans code natif ; best effort (correction 7) |
| Types TS | Recopiés à la main dans `api.ts` | `tauri-specta` | Une douzaine de commandes ; une dépendance de moins |

## Le comment

- **`session.rs`** : `Session` pur (sans Tauri), horloge injectée (`now: Instant`) et
  fournisseur de paramètres KDF injecté (calibrage réel en prod, paramètres rapides en test).
  Toute modification se fait sur un clone de `UnlockedVault`, enregistré puis substitué :
  si l'écriture échoue, la mémoire ne change pas.
- **Attente croissante** : après le n-ième échec, prochain essai permis après
  min(2^(n−1), 30) s. S'applique au déverrouillage et à la vérification du mot de passe actuel
  au changement de mot de passe. En mémoire seulement (remis à zéro au redémarrage, assumé :
  chaque essai coûte déjà Argon2).
- **Calibrage** : une mesure aux défauts, puis mise à l'échelle vers 0,75 s : `m` d'abord
  (plafond 256 Mio), puis `t` (plafond 10). Fonction pure testée avec des mesures simulées.
- **Changement de mot de passe** : vérification du mot de passe actuel en temps constant
  (`subtle`), nouvelle KEK et nouvelle DEK (phase 3), écriture du coffre, puis réécriture de
  chaque `bak*` lisible avec l'ancien mot de passe sous les nouvelles clés ; une sauvegarde
  illisible avec l'ancien mot de passe (mot de passe encore plus ancien ou fichier abîmé) est
  supprimée, pour qu'aucun ancien mot de passe n'ouvre plus rien.
- **Stockage durci** (reports de la phase 3) : `bak1` est `fsync` ; pas de rotation si `bak1`
  est déjà identique au coffre (des échecs d'écriture répétés ne font plus disparaître les
  anciennes sauvegardes) ; un échec de `fsync` du dossier n'est pas une erreur.
- **États** : `no_vault`, `restorable` (pas de coffre mais une sauvegarde), `locked`,
  `unlocked`. Création refusée si un coffre ou une sauvegarde existe. Restauration = copie de
  la sauvegarde la plus récente vers `vault.cipher`, puis déverrouillage normal.
- **Erreurs vers le front** : `{ code, message, retryAfterMs? }`, message générique en
  français, jamais de chemin ni de secret.
- **Tauri** : état `Arc<Mutex<Session>>` ; les commandes lourdes (Argon2) passent par
  `spawn_blocking` pour ne pas geler la fenêtre ; un fil « surveillant » verrouille et émet
  l'événement `vault-locked` ; verrouillage aussi à la sortie (`RunEvent::Exit`).
  `tauri-plugin-single-instance` ramène la fenêtre existante. ACL : `AppManifest::commands`
  dans `build.rs` + permissions `allow-…` dans la capability. CSP : ajout de
  `connect-src ipc: http://ipc.localhost`.
- **Front** : `src/lib/api.ts` (une fonction par commande, y compris celles du style de
  fenêtre de la phase 2, déplacées ici), `onVaultLocked`, rapporteur d'activité limité à un
  appel toutes les 30 s.

## Laissé au constructeur

Noms internes, découpage des tests, texte exact des messages d'erreur (génériques, en français).
