# Cipher — Design

Date : 2026-12-21 · Statut : approuvé

Ce document complète le cahier des charges [`PROMPT_gestionnaire_mdp.md`](../../../PROMPT_gestionnaire_mdp.md),
qui reste la spécification de référence. Il consigne les décisions prises et les corrections
acceptées. En cas de conflit, **ce document l'emporte** sur le prompt.

## Intention

Une application de bureau hors ligne, chiffrée localement, au look macOS, que son auteur partage
via GitHub. Chaque utilisateur crée son propre coffre sur sa machine. On partage l'app, jamais
les données.

- **Objectifs** : sécurité crédible (crypto reconnue, zéro réseau), rendu macOS soigné,
  installation simple pour un ami en suivant le README.
- **Non-objectifs (V1)** : synchro, cloud, extension navigateur, TOTP, cartes, biométrie, HIBP.
- **Anti-objectifs** : crypto maison ; secret qui traverse le JS sans nécessité ; coffre commité ;
  appel réseau caché ; reproduction des ressources Apple (nom, logo, SF Pro, SF Symbols).

## Décisions

| Sujet | Décision |
|---|---|
| Nom | **Cipher** |
| Identifiant | `com.macmaga.cipher` → dossier de données `%APPDATA%\com.macmaga.cipher\` (Tauri nomme le dossier d'après l'identifiant) |
| Fichier coffre | `vault.cipher`, magic `CPHR` (remplace `PWMV`), sauvegardes `vault.cipher.bak1..3` |
| Dépôt | `Macmaga/cipher`, **privé** au début ; public avant la première release destinée aux amis |
| Machine de test | Windows 11 (principal). macOS testé sur un Mac d'emprunt via un build CI téléchargé (pas d'outillage installé dessus) |
| Bouton rouge | **Quitte l'app** par défaut. Option « masquer dans la zone de notification » dans les réglages. Toujours : coffre verrouillé et mémoire effacée |
| Style | **CSS Modules** + `tokens.css` (variables CSS pour thèmes). Valeurs au pixel du prompt, thèmes par variables : Tailwind n'apporte rien ici |
| Animations | **Motion** (ex-Framer Motion) pour sheets, stagger, tremblement, cadre de fenêtre. **Feux tricolores en CSS pur** |
| CI | Dépôt privé : Windows + Linux à chaque push/PR ; macOS en `workflow_dispatch` et sur tags (minutes macOS ×10). Matrice complète une fois public |

## Corrections acceptées du prompt

1. **Fenêtre macOS** : `decorations: false` est incompatible avec les feux natifs `Overlay`.
   Config par plateforme : `tauri.macos.conf.json` avec `decorations: true`,
   `titleBarStyle: "Overlay"`, `hiddenTitle: true`. Windows/Linux : `decorations: false`.
2. **Windows, transparence** : `transparent + decorations:false` perd l'ombre DWM, les coins
   arrondis Win11 et le snap ; le redimensionnement par les bords devient manuel. Phase 2 :
   prototyper **A** (transparente, animations complètes, ombre/resize gérés) et **B** (opaque,
   ombre/coins/snap natifs, animations limitées au contenu). Choix final par l'utilisateur.
3. **Argon2** : la crate `argon2` (RustCrypto) calcule les voies séquentiellement, `p = 4`
   coûte ~×4. On calibre `m`/`t` par mesure pour viser 0,5–1 s ; paramètres dans l'en-tête.
4. **`Ctrl+C`** : copie le mot de passe **uniquement** si le focus est sur la liste/détail et
   qu'aucun texte n'est sélectionné ; sinon copie native.
5. **Presse-papiers Windows** : poser les formats d'exclusion
   (`ExcludeClipboardContentFromMonitorProcessing`, `CanIncludeInClipboardHistory = 0`,
   `CanUploadToCloudClipboard = 0`) via l'API Win32 depuis Rust, pour éviter l'historique
   Win+V et la synchro cloud. Comparaison « contenu inchangé » par empreinte, pas par copie
   du secret.
6. **Plugins Tauri 2** : `tauri-plugin-opener` (remplace `shell:open`), restreint aux URL
   http/https validées côté Rust ; `tauri-plugin-dialog` pour choisir les fichiers
   d'import/export, lecture/écriture faites en Rust.
7. **Mise en veille** : Tauri ne l'expose pas. Détection par OS au mieux (événements
   d'alimentation Windows, etc.), documentée comme best effort.
8. **Limite mémoire** : le coffre déchiffré vit en mémoire Rust ; certaines copies
   intermédiaires (sérialisation JSON) ne sont pas garanties effacées. Effacement au mieux
   (`zeroize`/`secrecy`, audit `zeroize-audit` en phase 10), limite écrite dans SECURITY.md.

## Demandes du propriétaire après le test de la phase 5

- **Phase 6 — Vérificateur de mot de passe** : un outil « Tester un mot de passe », à côté du
  générateur. Il prend n'importe quel mot de passe saisi et affiche, **hors ligne**, sa robustesse
  (zxcvbn, déjà embarqué), l'entropie estimée, le temps de cassage estimé et des conseils en
  français. Rien n'est enregistré ni journalisé, et le champ est vidé à la fermeture. La
  vérification des fuites (Have I Been Pwned) reste en V2, car elle touche au réseau.
- **Phase 7 — Panneau Apparence** dans Réglages (bouton Réglages en bas de la barre latérale,
  `Ctrl/Cmd+,`) :
  - thème Système / Clair / Sombre ;
  - style de fenêtre Transparent / Opaque (remplace le raccourci temporaire de la phase 2) ;
  - **fond de la fenêtre** au choix (quelques fonds embarqués, aucun téléchargement) ;
  - **couleur d'accent** au choix (palette, contraste vérifié en clair et en sombre).
- **À préciser avec le propriétaire** : « les bordures sont trop loin de la fin de la page »
  (retour du test de la phase 5, écran non identifié). Lui redemander une capture d'écran ;
  à traiter au plus tard avec l'Apparence (phase 7) ou les finitions (phase 9).

## Approches considérées

- **Tauri 2 + Rust + React (retenue, imposée)** : crypto native, petit binaire, look HTML/CSS.
- Electron : look identique mais binaire lourd, crypto en Node, surface d'attaque plus large.
- Python (PySide) : look macOS difficile, faux positifs antivirus sur les .exe packagés.

## Laissé au constructeur

Versions exactes des crates/paquets (vérifiées à l'installation), structure interne des modules
dans l'arborescence de la section 6 du prompt, bibliothèque i18n (`i18next` pressenti),
`@zxcvbn-ts/core` comme implémentation zxcvbn embarquée.
