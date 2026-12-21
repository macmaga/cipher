# Tester Cipher sur macOS

Ce guide explique comment obtenir une version de test de Cipher pour Mac et vérifier que la fenêtre se comporte bien. Aucune connaissance technique n'est nécessaire.

Cette version n'est pas signée avec un certificat Apple : macOS la bloque par défaut, d'où les étapes 4 et 5.

## Prérequis

Le workflow n'apparaît dans l'onglet Actions qu'une fois la phase 2 fusionnée dans `main` (demandez à Claude de le faire après votre accord). Ensuite, vous choisirez la branche à compiler dans le menu « Run workflow ».

## 1. Lancer la fabrication de l'application

1. Ouvrez le dépôt sur GitHub, puis l'onglet **Actions**.
2. Dans la liste de gauche, cliquez sur **macOS preview**.
3. Cliquez sur **Run workflow**, choisissez la branche à tester (`main` après la fusion), puis validez avec le bouton vert **Run workflow**.
4. Attendez la fin (environ 15 à 30 minutes). Une coche verte indique que c'est réussi.

Chaque lancement consomme environ 150 minutes des 2 000 minutes gratuites par mois d'un dépôt privé. Ne le relancez donc pas sans raison.

## 2. Télécharger le résultat

1. Cliquez sur l'exécution terminée.
2. En bas de la page, dans **Artifacts**, cliquez sur **cipher-macos-preview**. Un fichier .zip est téléchargé (il reste disponible 7 jours).
3. Double-cliquez sur le .zip pour l'extraire : vous obtenez `cipher-macos-preview.tar.gz`.
4. Double-cliquez sur ce fichier .tar.gz : l'application **Cipher.app** apparaît dans le dossier Téléchargements.

## 3. Déplacer l'application

Vous pouvez laisser `Cipher.app` dans le dossier Téléchargements.

## 4. Retirer le blocage de macOS

L'application n'est pas signée et vient d'Internet : macOS la marque comme suspecte et refuse de l'ouvrir. On retire cette marque ainsi :

1. Ouvrez l'application **Terminal** (Spotlight : Cmd+Espace, tapez « Terminal »).
2. Tapez `xattr -cr ` (avec une espace à la fin), puis faites glisser `Cipher.app` depuis le Finder dans la fenêtre du Terminal : son chemin exact s'écrit tout seul. Appuyez sur Entrée.

## 5. Ouvrir Cipher

Double-cliquez sur `Cipher.app`.

Si macOS la bloque encore (versions récentes) : ouvrez **Réglages Système**, puis **Confidentialité et sécurité**, descendez jusqu'au message sur Cipher et cliquez sur **Ouvrir quand même**. Confirmez.

## 6. Liste de vérification

Cochez chaque point et notez ce qui ne va pas.

- [ ] Les trois boutons ronds (rouge, jaune, vert) sont ceux de macOS et sont centrés verticalement dans la barre du haut (52 px de hauteur).
- [ ] On déplace la fenêtre en faisant glisser la barre du haut.
- [ ] Un double-clic sur la barre du haut agrandit ou restaure la fenêtre.
- [ ] Les animations à l'ouverture et à la fermeture de la fenêtre sont fluides.
- [ ] Le raccourci **Cmd+Ctrl+Shift+W** fait apparaître un bandeau « Redémarrer pour appliquer » : cliquez sur « Redémarrer ». Après le redémarrage, le style passe de Transparent à Opaque (ou l'inverse). Essayez dans les deux sens et comparez l'aspect.
- [ ] Après avoir redimensionné et déplacé la fenêtre, puis quitté et relancé Cipher, la taille et la position sont retrouvées.

Par défaut, sur Mac, le style est Transparent.

## En cas de problème

Notez le style actif (Transparent ou Opaque), la version de macOS, et ajoutez une capture d'écran si possible.
