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
  session: "Verrouillage",
  autoLock: "Verrouillage automatique",
  autoLockHint: "Simule une inactivité trop longue. Le coffre doit être ouvert.",
  autoLockClosed: "Le coffre est déjà verrouillé : ouvrez-le d’abord.",
  forgot: "Mot de passe oublié : lien reçu par email",
  forgotHint: "Simulation d’écran : l’envoi d’emails n’existe pas encore.",
  link: { valid: "Lien valide", expired: "Lien expiré", used: "Lien déjà utilisé" },
  errors: "Erreurs possibles",
  showErrors: "Afficher les erreurs",
  linkBadge: "Simulation",
  linkValid:
    "Le lien est valide. Il ne suffit pas : la clé de récupération est nécessaire pour garder vos données.",
  linkExpired: "Ce lien a expiré. Un lien est valable 15 minutes.",
  linkUsed: "Ce lien a déjà servi. Un lien ne marche qu’une seule fois.",
  linkContinue: "Continuer",
  linkBack: "Retour à Cipher",
} as const;
