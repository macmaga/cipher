/**
 * Texts of the test mode. Kept out of `src/i18n` on purpose: the French catalog ships with the
 * release, these must not.
 */
export const s = {
  open: "Admin / Test",
  title: "Admin / Test",
  intro:
    "Coffre de test, données fictives. Ce panneau ne peut pas ouvrir de coffre : le mot de passe est dans le fichier des identifiants.",
  working: "Un instant…",
  close: "Fermer le panneau",
  credentials: "Ouvrir le fichier des identifiants",
  vault: "Coffre de test",
  fill: "Remplir",
  fillHint: "Recrée le coffre avec plus de 120 éléments variés.",
  empty: "Vider",
  emptyHint: "Recrée le coffre sans aucun élément.",
  firstRun: "Première connexion",
  firstRunHint: "Supprime le coffre de test : Cipher démarre comme au premier lancement.",
  damage: "Abîmer le coffre",
  damageHint:
    "Change un octet du fichier, comme un disque défaillant. Le bon mot de passe sera refusé : l’écran de verrouillage propose une sauvegarde au bout de deux essais.",
  session: "Verrouillage",
  autoLock: "Verrouillage automatique",
  autoLockHint: "Simule une inactivité trop longue. Le coffre doit être ouvert.",
  autoLockClosed: "Le coffre est déjà verrouillé : ouvrez-le d’abord.",
  mail: "Emails (faux envoi, sans Internet)",
  mailHint:
    "Les emails de Cipher arrivent ici. Demandez un lien dans Réglages › Sécurité ou avec « Mot de passe oublié ? », puis ouvrez-le.",
  mailRefresh: "Actualiser la boîte",
  mailEmpty: "Aucun email.",
  mailFrom: "De",
  mailTo: "À",
  mailOpen: "Ouvrir le lien",
  mailExpire: "Faire expirer les liens",
  mailDown: "Simuler une panne d’envoi",
  ageOutage: "Avancer la panne de 24 h",
  noOutage:
    "Aucune panne en cours : cochez « Simuler une panne d’envoi », puis demandez un lien avec « Mot de passe oublié ? ».",
  errors: "Erreurs possibles",
  showErrors: "Afficher les erreurs",
  page: {
    valid: {
      title: "Confirmer la demande",
      text: "Cette page s’ouvrira dans le navigateur. Confirmez, puis revenez dans Cipher.",
    },
    confirmed: { title: "C’est confirmé", text: "Revenez dans Cipher : il continue tout seul." },
    used: { title: "Lien déjà utilisé", text: "Un lien ne marche qu’une seule fois." },
    expired: {
      title: "Lien expiré",
      text: "Un lien est valable 15 minutes, et le dernier envoyé remplace les autres.",
    },
    unknown: { title: "Lien inconnu", text: "Ce lien ne vient pas de Cipher." },
  },
  pageBadge: "Fausse page web",
  pageConfirm: "Confirmer",
  pageBack: "Retour à Cipher",
} as const;
