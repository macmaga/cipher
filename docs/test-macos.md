# Tester Cipher sur macOS

Aucune connaissance technique n'est nécessaire. Utilisez des données fictives.

## Installer

1. Sur GitHub, téléchargez le fichier `.dmg` de la version à tester. Pour un essai avant publication :
   onglet **Actions** › **Release** › l'exécution voulue › **Artifacts** › `installers-macOS` (un .zip
   qui contient le `.dmg`, gardé 7 jours).
2. Ouvrez le `.dmg` et glissez Cipher dans **Applications**.
3. Ouvrez Cipher. macOS le bloque, car il n'est pas signé : allez dans **Réglages Système** ›
   **Confidentialité et sécurité**, descendez jusqu'au message sur Cipher, puis cliquez sur **Ouvrir
   quand même**.

## Liste de vérification

- [ ] Les trois boutons ronds (rouge, jaune, vert) sont ceux de macOS et sont bien centrés dans la barre.
- [ ] On déplace la fenêtre par la barre du haut ; un double-clic dessus l'agrandit.
- [ ] Créer un coffre, l'ouvrir, le verrouiller avec `⌘L`, le rouvrir.
- [ ] Copier un mot de passe, le coller ailleurs ; il disparaît du presse-papiers après 30 secondes.
- [ ] Réglages › Apparence : les styles Transparent et Opaque fonctionnent après un redémarrage.
- [ ] Réglages › Import et export : exporter une sauvegarde, puis la retrouver dans le Finder.
- [ ] « Ouvrir » un site ouvre le navigateur.
- [ ] Après avoir quitté et relancé Cipher, la taille et la position de la fenêtre sont retrouvées.

## En cas de problème

Notez la version de macOS et ce que vous faisiez, avec une capture d'écran sans donnée réelle.
