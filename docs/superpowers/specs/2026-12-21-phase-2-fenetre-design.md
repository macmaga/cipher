# Phase 2 — Fenêtre façon macOS : design

Date : 2026-12-21 · Statut : approuvé · Complète `2026-12-21-cipher-design.md` et le prompt §5.1–5.3.

## Intention
Donner à Cipher une fenêtre qui se comporte comme une app Mac : barre de titre de 52 px
déplaçable, double-clic = agrandir/restaurer, feux tricolores (survol du groupe, gris si
inactive, clavier, `aria-label`), animations d'ouverture / fermeture / réduction façon Mac,
fondu simple si `prefers-reduced-motion`, taille et position mémorisées. Aucune fonctionnalité
de coffre dans cette phase.

## Décisions
- **macOS** : vrais feux natifs (`decorations: true`, `titleBarStyle: "Overlay"`,
  `hiddenTitle: true`, `trafficLightPosition` aligné sur la barre de 52 px). Pas de feux HTML.
- **Windows / Linux** : feux dessinés en HTML/CSS pur (valeurs exactes du prompt §5.2).
- **Deux styles de fenêtre conservés dans l'app finale** (révision du 2026-12-21, demande de
  l'utilisateur) : réglage « Style de fenêtre : Transparent / Opaque » enregistré dans les
  préférences (`preferences.json`, dossier de config de l'app, aucun secret). La fenêtre n'est plus
  déclarée dans `tauri.conf.json` : Rust la crée au démarrage selon ce réglage.
  - **Opaque** : `decorations: false` (Windows/Linux), `transparent: false`, `shadow: true` → ombre,
    coins arrondis Win11, snap et redimensionnement natifs ; animations limitées au contenu.
  - **Transparent** : `transparent: true`, `shadow: true`, effet Mica (Windows 11) / vibrancy
    (macOS, `macOSPrivateApi`), sans marge autour du contenu (évite une zone invisible qui capte
    les clics). Repli : fond semi-opaque si l'effet est indisponible (Windows 10).
  - **Linux** : opaque uniquement (transparence WebKitGTK peu fiable) ; le réglage y est ignoré.
  - **Défaut** : Windows = **Opaque**, macOS = **Transparent**, Linux = Opaque. Raison (Windows) :
    l'opaque garde tout ce que Windows fait nativement (ombre, coins, snap, redimensionnement par
    les bords, comportement identique sous Windows 10 et 11) ; le transparent dépend de Mica
    (absent sous Windows 10) et perd l'ombre/les coins natifs dans certaines configurations de
    WebView2. Sur macOS, la fenêtre garde sa bordure native : le transparent y est sûr et plus
    fidèle au style Mac.
  - **Changer de style** demande un redémarrage : bandeau « Redémarrer pour appliquer » avec un
    bouton qui relance l'app.
  - **Test temporaire** : raccourci `Ctrl+Alt+Shift+W` (sur macOS `Cmd+Ctrl+Shift+W`, car Option modifie la touche) : bascule le réglage et affiche le bandeau.
    Le vrai contrôle ira dans le panneau Apparence en phase 7, qui supprimera ce raccourci.
- **Flou** : option native Tauri 2 `windowEffects` — la crate `window-vibrancy` n'est pas utilisée.
- **Effet génie** : version simplifiée du prompt (scaleX 1→0.3, scaleY 1→0.05, translateY, opacité,
  350 ms). Le vrai effet déformé n'est fait que si l'utilisateur le demande après essai.
- **Bouton rouge** : animation 180 ms puis fermeture de l'app. L'option « masquer dans la zone de
  notification » arrive en phase 7.
- **Test macOS** : workflow GitHub `macos-preview` lancé à la main, qui produit une `.app`
  universelle téléchargeable (signature ad hoc), avec un mode d'emploi en français.
- **Tests** : Vitest + Testing Library sur le comportement des feux et du cadre (API fenêtre
  injectée, simulable) ; vérification visuelle dans le navigateur intégré (l'API fenêtre ne fait
  rien hors de Tauri) ; essais manuels par l'utilisateur sur Windows puis sur le Mac.

## Approches considérées
- **Composants partagés + 2 configs Tauri (retenue)** : un seul code, comparaison honnête.
- Deux branches de prototype séparées : duplication, comparaison plus lente.
- Choisir sans prototype : décision à l'aveugle sur un point visible et sensible.

## Laissé au constructeur
Découpage interne des composants, noms des classes CSS, détection de la plateforme
(`navigator.userAgent` suffit, pas de plugin `os`).
