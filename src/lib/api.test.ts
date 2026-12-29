import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  archiveVault,
  chooseBackup,
  importBackup,
  openBackup,
  chooseCsv,
  importCsv,
  cancelImport,
  openImportFolder,
  deleteImportFile,
  exportBrowsers,
  openBrowserExport,
  findBrowserExport,
  exportBackup,
  exportCsv,
  emailStatus,
  sendResetEmail,
  sendVerificationEmail,
  beginRecoveryKey,
  confirmRecoveryKey,
  copyRecoveryKey,
  hasRecoveryKey,
  oldBackupsRemain,
  recoverVault,
  changeMasterPassword,
  createEntry,
  createVault,
  deleteEntry,
  duplicateEntry,
  emptyTrash,
  getEntry,
  getWindowStyle,
  isApiError,
  listEntries,
  lockVault,
  onVaultLocked,
  reportActivity,
  restartApp,
  openAutomaticBackup,
  restoreBackup,
  restoreEntry,
  revealPassword,
  setWindowStyle,
  trashEntry,
  unlockVault,
  updateEntry,
  vaultStatus,
  type EntryInput,
} from "./api";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const input: EntryInput = {
  title: "t",
  favorite: false,
  tags: [],
  folder: null,
  fields: { type: "secure_note", text: "x" },
};

beforeEach(() => {
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
});

const cases: [string, () => Promise<unknown>, string, Record<string, unknown>?][] = [
  ["vaultStatus", () => vaultStatus(), "vault_status"],
  ["createVault", () => createVault("p"), "create_vault", { password: "p" }],
  ["unlockVault", () => unlockVault("x"), "unlock_vault", { password: "x" }],
  ["lockVault", () => lockVault(), "lock_vault"],
  [
    "changeMasterPassword",
    () => changeMasterPassword("a", "b"),
    "change_master_password",
    { current: "a", next: "b" },
  ],
  ["hasRecoveryKey", () => hasRecoveryKey(), "has_recovery_key"],
  ["oldBackupsRemain", () => oldBackupsRemain(), "old_backups_remain"],
  ["beginRecoveryKey", () => beginRecoveryKey(null), "begin_recovery_key", { current: null }],
  ["confirmRecoveryKey", () => confirmRecoveryKey("t"), "confirm_recovery_key", { typed: "t" }],
  ["copyRecoveryKey", () => copyRecoveryKey(), "copy_recovery_key"],
  ["recoverVault", () => recoverVault("k", "n"), "recover_vault", { key: "k", next: "n" }],
  ["archiveVault", () => archiveVault(), "archive_vault"],
  ["emailStatus", () => emailStatus(), "email_status"],
  [
    "sendVerificationEmail",
    () => sendVerificationEmail("a@b.fr", null),
    "send_verification_email",
    { address: "a@b.fr", current: null },
  ],
  ["sendResetEmail", () => sendResetEmail(), "send_reset_email"],
  [
    "openAutomaticBackup",
    () => openAutomaticBackup("p"),
    "open_automatic_backup",
    { password: "p" },
  ],
  ["restoreBackup", () => restoreBackup(), "restore_backup"],
  ["reportActivity", () => reportActivity(), "report_activity"],
  ["listEntries", () => listEntries(), "list_entries"],
  ["getEntry", () => getEntry("i"), "get_entry", { id: "i" }],
  ["revealPassword", () => revealPassword("i"), "reveal_password", { id: "i" }],
  ["createEntry", () => createEntry(input), "create_entry", { input }],
  ["updateEntry", () => updateEntry("i", input), "update_entry", { id: "i", input }],
  ["duplicateEntry", () => duplicateEntry("i"), "duplicate_entry", { id: "i" }],
  ["trashEntry", () => trashEntry("i"), "trash_entry", { id: "i" }],
  ["restoreEntry", () => restoreEntry("i"), "restore_entry", { id: "i" }],
  ["deleteEntry", () => deleteEntry("i"), "delete_entry", { id: "i" }],
  ["emptyTrash", () => emptyTrash(), "empty_trash"],
  ["getWindowStyle", () => getWindowStyle(), "get_window_style"],
  ["setWindowStyle", () => setWindowStyle("opaque"), "set_window_style", { style: "opaque" }],
  ["chooseBackup", () => chooseBackup(), "choose_backup"],
  ["importBackup", () => importBackup("p"), "import_backup", { password: "p" }],
  ["openBackup", () => openBackup("p"), "open_backup", { password: "p" }],
  ["chooseCsv", () => chooseCsv(), "choose_csv"],
  ["importCsv", () => importCsv(), "import_csv"],
  ["cancelImport", () => cancelImport(), "cancel_import"],
  ["openImportFolder", () => openImportFolder(), "open_import_folder"],
  ["deleteImportFile", () => deleteImportFile(), "delete_import_file"],
  ["exportBrowsers", () => exportBrowsers(), "export_browsers"],
  [
    "openBrowserExport",
    () => openBrowserExport("operagx"),
    "open_browser_export",
    { browser: "operagx" },
  ],
  ["findBrowserExport", () => findBrowserExport(), "find_browser_export"],
  ["exportBackup", () => exportBackup(), "export_backup"],
  ["exportCsv", () => exportCsv("p"), "export_csv", { password: "p" }],
  ["restartApp", () => restartApp(), "restart_app"],
];

it.each(cases)("%s invokes the right command", async (_n, call, cmd, args) => {
  await call();
  if (args) expect(invoke).toHaveBeenCalledWith(cmd, args);
  else expect(invoke).toHaveBeenCalledWith(cmd);
});

it("returns the invoke result", async () => {
  vi.mocked(invoke).mockResolvedValue("secret");
  await expect(revealPassword("i")).resolves.toBe("secret");
});

it("isApiError recognises the Rust error shape", () => {
  expect(isApiError({ code: "wrong_password", message: "m" })).toBe(true);
  expect(isApiError({ code: "too_many_attempts", message: "m", retryAfterMs: 5 })).toBe(true);
  expect(isApiError(null)).toBe(false);
  expect(isApiError("boom")).toBe(false);
  expect(isApiError({ code: 3, message: "m" })).toBe(false);
  expect(isApiError({ code: "x" })).toBe(false);
});

it("onVaultLocked listens to vault-locked and forwards the unlisten", async () => {
  const unlisten = vi.fn();
  vi.mocked(listen).mockResolvedValue(unlisten);
  const cb = vi.fn();
  const stop = await onVaultLocked(cb);
  expect(listen).toHaveBeenCalledWith("vault-locked", expect.any(Function));
  const handler = vi.mocked(listen).mock.calls[0][1] as () => void;
  handler();
  expect(cb).toHaveBeenCalledOnce();
  expect(stop).toBe(unlisten);
});
