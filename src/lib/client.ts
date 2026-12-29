// Abstraction over the Rust commands so screens can run against a demo client in tests/dev.
import * as api from "./api";

export interface ApiClient {
  vaultStatus: typeof api.vaultStatus;
  createVault: typeof api.createVault;
  unlockVault: typeof api.unlockVault;
  lockVault: typeof api.lockVault;
  changeMasterPassword: typeof api.changeMasterPassword;
  hasRecoveryKey: typeof api.hasRecoveryKey;
  oldBackupsRemain: typeof api.oldBackupsRemain;
  beginRecoveryKey: typeof api.beginRecoveryKey;
  confirmRecoveryKey: typeof api.confirmRecoveryKey;
  copyRecoveryKey: typeof api.copyRecoveryKey;
  recoverVault: typeof api.recoverVault;
  archiveVault: typeof api.archiveVault;
  emailStatus: typeof api.emailStatus;
  sendVerificationEmail: typeof api.sendVerificationEmail;
  sendResetEmail: typeof api.sendResetEmail;
  openAutomaticBackup: typeof api.openAutomaticBackup;
  restoreBackup: typeof api.restoreBackup;
  reportActivity: typeof api.reportActivity;
  listEntries: typeof api.listEntries;
  getEntry: typeof api.getEntry;
  revealPassword: typeof api.revealPassword;
  createEntry: typeof api.createEntry;
  updateEntry: typeof api.updateEntry;
  duplicateEntry: typeof api.duplicateEntry;
  trashEntry: typeof api.trashEntry;
  restoreEntry: typeof api.restoreEntry;
  deleteEntry: typeof api.deleteEntry;
  emptyTrash: typeof api.emptyTrash;
  generatePassword: typeof api.generatePassword;
  copyEntryField: typeof api.copyEntryField;
  copyGenerated: typeof api.copyGenerated;
  openEntryUrl: typeof api.openEntryUrl;
  chooseBackup: typeof api.chooseBackup;
  importBackup: typeof api.importBackup;
  openBackup: typeof api.openBackup;
  chooseCsv: typeof api.chooseCsv;
  importCsv: typeof api.importCsv;
  cancelImport: typeof api.cancelImport;
  openImportFolder: typeof api.openImportFolder;
  deleteImportFile: typeof api.deleteImportFile;
  exportBrowsers: typeof api.exportBrowsers;
  openBrowserExport: typeof api.openBrowserExport;
  findBrowserExport: typeof api.findBrowserExport;
  exportBackup: typeof api.exportBackup;
  exportCsv: typeof api.exportCsv;
  getPreferences: typeof api.getPreferences;
  updatePreferences: typeof api.updatePreferences;
  appInfo: typeof api.appInfo;
  vaultLocation: typeof api.vaultLocation;
  openVaultFolder: typeof api.openVaultFolder;
  openSourcePage: typeof api.openSourcePage;
  browserStatus: typeof api.browserStatus;
  setBrowserFill: typeof api.setBrowserFill;
  unlinkBrowser: typeof api.unlinkBrowser;
  browserRequest: typeof api.browserRequest;
  answerBrowserRequest: typeof api.answerBrowserRequest;
  openExtensionFolder: typeof api.openExtensionFolder;
  onBrowserRequest: typeof api.onBrowserRequest;
  onVaultLocked: typeof api.onVaultLocked;
  closeMainWindow: typeof api.closeMainWindow;
}

export const realClient: ApiClient = {
  vaultStatus: api.vaultStatus,
  createVault: api.createVault,
  unlockVault: api.unlockVault,
  lockVault: api.lockVault,
  changeMasterPassword: api.changeMasterPassword,
  hasRecoveryKey: api.hasRecoveryKey,
  oldBackupsRemain: api.oldBackupsRemain,
  beginRecoveryKey: api.beginRecoveryKey,
  confirmRecoveryKey: api.confirmRecoveryKey,
  copyRecoveryKey: api.copyRecoveryKey,
  recoverVault: api.recoverVault,
  archiveVault: api.archiveVault,
  emailStatus: api.emailStatus,
  sendVerificationEmail: api.sendVerificationEmail,
  sendResetEmail: api.sendResetEmail,
  openAutomaticBackup: api.openAutomaticBackup,
  restoreBackup: api.restoreBackup,
  reportActivity: api.reportActivity,
  listEntries: api.listEntries,
  getEntry: api.getEntry,
  revealPassword: api.revealPassword,
  createEntry: api.createEntry,
  updateEntry: api.updateEntry,
  duplicateEntry: api.duplicateEntry,
  trashEntry: api.trashEntry,
  restoreEntry: api.restoreEntry,
  deleteEntry: api.deleteEntry,
  emptyTrash: api.emptyTrash,
  generatePassword: api.generatePassword,
  copyEntryField: api.copyEntryField,
  copyGenerated: api.copyGenerated,
  openEntryUrl: api.openEntryUrl,
  chooseBackup: api.chooseBackup,
  importBackup: api.importBackup,
  openBackup: api.openBackup,
  chooseCsv: api.chooseCsv,
  importCsv: api.importCsv,
  cancelImport: api.cancelImport,
  openImportFolder: api.openImportFolder,
  deleteImportFile: api.deleteImportFile,
  exportBrowsers: api.exportBrowsers,
  openBrowserExport: api.openBrowserExport,
  findBrowserExport: api.findBrowserExport,
  exportBackup: api.exportBackup,
  exportCsv: api.exportCsv,
  getPreferences: api.getPreferences,
  updatePreferences: api.updatePreferences,
  appInfo: api.appInfo,
  vaultLocation: api.vaultLocation,
  openVaultFolder: api.openVaultFolder,
  openSourcePage: api.openSourcePage,
  browserStatus: api.browserStatus,
  setBrowserFill: api.setBrowserFill,
  unlinkBrowser: api.unlinkBrowser,
  browserRequest: api.browserRequest,
  answerBrowserRequest: api.answerBrowserRequest,
  openExtensionFolder: api.openExtensionFolder,
  onBrowserRequest: api.onBrowserRequest,
  onVaultLocked: api.onVaultLocked,
  closeMainWindow: api.closeMainWindow,
};
