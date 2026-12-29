// Single entry point from the front to Rust: one typed function per Tauri command.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { WindowStyle } from "./windowStyle";

export type VaultStatus = "no_vault" | "restorable" | "locked" | "unlocked";
export type EntryKindTag = "login" | "secure_note";

export interface EntrySummary {
  id: string;
  kind: EntryKindTag;
  title: string;
  url: string | null;
  username: string | null;
  favorite: boolean;
  tags: string[];
  folder: string | null;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface HistoryStamp {
  changedAt: number;
}

export interface EntryDetail extends EntrySummary {
  notes: string | null;
  text: string | null;
  hasPassword: boolean;
  passwordHistory: HistoryStamp[];
}

export type EntryFieldsInput =
  | {
      type: "login";
      url: string;
      username: string;
      /** Omitted/null on update = unchanged; empty on creation. */
      password?: string | null;
      notes: string;
    }
  | { type: "secure_note"; text: string };

export interface EntryInput {
  title: string;
  favorite: boolean;
  tags: string[];
  folder: string | null;
  fields: EntryFieldsInput;
}

export type ApiErrorCode =
  | "no_vault"
  | "already_exists"
  | "locked"
  | "wrong_password"
  | "wrong_recovery_key"
  | "too_many_attempts"
  | "unsupported_version"
  | "password_too_short"
  | "not_found"
  | "invalid_input"
  | "save_failed"
  | "read_failed"
  | "clipboard_unavailable"
  | "invalid_email"
  | "email_unavailable"
  | "email_link_required"
  | "invalid_file"
  | "open_failed"
  | "export_failed"
  | "export_in_vault_folder"
  | "browser_fill_failed"
  | "delete_failed";

export interface ApiError {
  code: ApiErrorCode;
  message: string;
  retryAfterMs?: number;
}

export function isApiError(e: unknown): e is ApiError {
  if (typeof e !== "object" || e === null) return false;
  const o = e as Record<string, unknown>;
  return typeof o.code === "string" && typeof o.message === "string";
}

export const vaultStatus = () => invoke<VaultStatus>("vault_status");
export const createVault = (password: string) => invoke<void>("create_vault", { password });
export const unlockVault = (password: string) => invoke<void>("unlock_vault", { password });
export const lockVault = () => invoke<void>("lock_vault");
export const changeMasterPassword = (current: string, next: string) =>
  invoke<void>("change_master_password", { current, next });
/** Unlocked: whether the vault has a recovery key. Locked: whether its file says so. */
export const hasRecoveryKey = () => invoke<boolean>("has_recovery_key");
/** A backup may still open with a retired password or recovery key (retried at each unlock). */
export const oldBackupsRemain = () => invoke<boolean>("old_backups_remain");
/**
 * Returns a new recovery key, to show once; inactive until `confirmRecoveryKey`. `current` may
 * be null only right after the master password was set (creation, change, recovery).
 */
export const beginRecoveryKey = (current: string | null) =>
  invoke<string>("begin_recovery_key", { current });
/** `typed`: the last two groups of the key just shown, or the whole key. */
export const confirmRecoveryKey = (typed: string) =>
  invoke<void>("confirm_recovery_key", { typed });
/** Rust copies the key it has on screen, out of the clipboard history, and clears it after 60 s. */
export const copyRecoveryKey = () => invoke<CopyResult>("copy_recovery_key");
export const recoverVault = (key: string, next: string) =>
  invoke<void>("recover_vault", { key, next });
/** Moves the locked vault aside (nothing is deleted) so that an empty one can be created. */
export const archiveVault = () => invoke<void>("archive_vault");

/** Email part of the reset. Addresses are masked ("m…@exemple.com"). */
export interface EmailStatus {
  /** False when this build cannot send emails: show nothing about them. */
  available: boolean;
  address: string | null;
  pending: { purpose: "verify" | "reset"; address: string; expired: boolean } | null;
  /** A reset link was opened: the recovery key may now be used. */
  resetConfirmed: boolean;
  /** The service has been failing for a day: the recovery key alone may now be used. */
  keyAlone: boolean;
  /** During an outage: when a new failure will allow the key alone (Unix ms). */
  keyAloneAt: number | null;
}
/** Also applies a link opened since the last call. */
export const emailStatus = () => invoke<EmailStatus>("email_status");
/** `current` (master password) is needed only to replace an address. */
export const sendVerificationEmail = (address: string, current: string | null) =>
  invoke<void>("send_verification_email", { address, current });
/** Lock screen: emails a reset link to the registered address. */
export const sendResetEmail = () => invoke<void>("send_reset_email");
/** For a vault that may be damaged. Returns when the opened backup was saved, null: not needed. */
export const openAutomaticBackup = (password: string) =>
  invoke<number | null>("open_automatic_backup", { password });
export const restoreBackup = () => invoke<void>("restore_backup");
export const reportActivity = () => invoke<void>("report_activity");

export const listEntries = () => invoke<EntrySummary[]>("list_entries");
export const getEntry = (id: string) => invoke<EntryDetail>("get_entry", { id });
export const revealPassword = (id: string) => invoke<string>("reveal_password", { id });
export const createEntry = (input: EntryInput) => invoke<EntryDetail>("create_entry", { input });
export const updateEntry = (id: string, input: EntryInput) =>
  invoke<EntryDetail>("update_entry", { id, input });
export const duplicateEntry = (id: string) => invoke<EntryDetail>("duplicate_entry", { id });
export const trashEntry = (id: string) => invoke<void>("trash_entry", { id });
export const restoreEntry = (id: string) => invoke<void>("restore_entry", { id });
export const deleteEntry = (id: string) => invoke<void>("delete_entry", { id });
export const emptyTrash = () => invoke<number>("empty_trash");

export type PassphraseSeparator = "hyphen" | "space" | "period" | "underscore" | "comma";

export type GeneratorOptions =
  | {
      mode: "random";
      length: number;
      lowercase: boolean;
      uppercase: boolean;
      digits: boolean;
      symbols: boolean;
      excludeAmbiguous: boolean;
    }
  | {
      mode: "passphrase";
      words: number;
      separator: PassphraseSeparator;
      capitalize: boolean;
      includeNumber: boolean;
      wordlist: "eff_en";
    };

export const generatePassword = (options: GeneratorOptions) =>
  invoke<{ password: string; entropyBits: number }>("generate_password", { options });

export type CopyField = "username" | "password";

export interface CopyResult {
  /** Seconds before Rust clears the clipboard (if it still holds our copy). */
  clearAfterSeconds: number;
}

/** Rust reads the secret and writes it to the clipboard itself: it never reaches the JS. */
export const copyEntryField = (id: string, field: CopyField) =>
  invoke<CopyResult>("copy_entry_field", { id, field });
export const copyGenerated = (text: string) => invoke<CopyResult>("copy_generated", { text });
/** Rust reads the entry website, validates it (http/https) and opens it itself. */
export const openEntryUrl = (id: string) => invoke<void>("open_entry_url", { id });

/** What a CSV file would add. Nothing is written before `importCsv`. */
export interface CsvPreview {
  fileName: string;
  source: "chrome" | "firefox" | "bitwarden";
  newEntries: number;
  duplicates: number;
  /** Line numbers that could not be read. */
  rejected: number[];
}
export interface ImportResult {
  added: number;
  /** Left out: the vault has them already. */
  known: number;
}
// Rust opens the file dialogs. A null result means that the user cancelled.
export const chooseBackup = () => invoke<string | null>("choose_backup");
/** Adds what the chosen backup has and the vault has not. `password`: the one of the backup. */
export const importBackup = (password: string) =>
  invoke<ImportResult>("import_backup", { password });
/** First launch: the chosen backup becomes the vault, and is open. */
export const openBackup = (password: string) => invoke<void>("open_backup", { password });
export const chooseCsv = () => invoke<CsvPreview | null>("choose_csv");
export const importCsv = () => invoke<ImportResult>("import_csv");
/** Forgets the chosen file, and stops waiting for a browser export. */
export const cancelImport = () => invoke<void>("cancel_import");
/** Opens the folder of the last CSV read. */
export const openImportFolder = () => invoke<void>("open_import_folder");
/** Deletes for good the CSV file that was just imported, if it has not changed. */
export const deleteImportFile = () => invoke<void>("delete_import_file");

export type ExportBrowser = "chrome" | "edge" | "brave" | "opera" | "operagx" | "firefox";
/** The installed ones. Empty where the guided import does not exist. */
export const exportBrowsers = () => invoke<ExportBrowser[]>("export_browsers");
/** Opens the browser (the address to paste is copied, except for Firefox) and waits for its file. */
export const openBrowserExport = (browser: ExportBrowser) =>
  invoke<void>("open_browser_export", { browser });
/** The file it wrote, ready for `importCsv`. Null: not yet. `not_found`: the wait is over. */
export const findBrowserExport = () => invoke<CsvPreview | null>("find_browser_export");
/** Returns the name of the file written. */
export const exportBackup = () => invoke<string | null>("export_backup");
/** Every password readable: `password` (master) is checked before the dialog. */
export const exportCsv = (password: string) => invoke<string | null>("export_csv", { password });

export const getWindowStyle = () => invoke<WindowStyle>("get_window_style");
export const setWindowStyle = (style: WindowStyle) =>
  invoke<boolean>("set_window_style", { style });
export type ThemeChoice = "system" | "light" | "dark";
export type AccentChoice = "blue" | "graphite" | "green" | "orange" | "red" | "pink" | "teal";
export type BackgroundChoice = "default" | "mist" | "slate" | "sand" | "forest" | "dawn";
export type WindowButtonsLook = "windows" | "apple";
export type CloseBehavior = "quit" | "hide";

/** Choices offered for the auto-lock delay (minutes) and the clipboard clearing delay (seconds). */
export const AUTO_LOCK_CHOICES = [1, 2, 5, 10, 15, 30, 60] as const;
export const CLIPBOARD_CLEAR_CHOICES = [10, 30, 60, 120] as const;

/** Effective preferences (defaults filled in by Rust). */
export interface Preferences {
  theme: ThemeChoice;
  accent: AccentChoice;
  background: BackgroundChoice;
  windowStyle: WindowStyle;
  windowButtons: WindowButtonsLook;
  closeBehavior: CloseBehavior;
  lockOnMinimize: boolean;
  autoLockMinutes: number;
  clipboardClearSeconds: number;
}

/** Partial update. The window style is changed with `setWindowStyle` (restart to apply). */
export type PreferencesPatch = Partial<Omit<Preferences, "windowStyle">>;

export interface AppInfo {
  name: string;
  version: string;
}

export const getPreferences = () => invoke<Preferences>("get_preferences");
export const updatePreferences = (patch: PreferencesPatch) =>
  invoke<Preferences>("update_preferences", { patch });
export const appInfo = () => invoke<AppInfo>("app_info");
export const vaultLocation = () => invoke<string>("vault_location");
/** Rust opens its own data folder / the project page: no path or URL comes from the front. */
export const openVaultFolder = () => invoke<void>("open_vault_folder");
export const openSourcePage = () => invoke<void>("open_source_page");

export const restartApp = () => invoke<void>("restart_app");

/** After the red button: the app is exiting, the window is hidden in the tray, or it stayed shown. */
export type CloseOutcome = "quit" | "hidden" | "shown";

/** Red button: Rust locks the vault, clears our clipboard copy, then quits or hides the window. */
export const closeMainWindow = () => invoke<CloseOutcome>("close_main_window");

export interface LinkedBrowser {
  id: string;
  name: string;
  linkedAt: number;
}

export interface BrowserStatus {
  /** Filling passwords in the browser is on, and works. */
  enabled: boolean;
  browsers: LinkedBrowser[];
}

/** A question asked from a browser. `key` goes back with the answer. */
export type BrowserRequest =
  | { kind: "link"; key: string; name: string; code: string }
  | { kind: "site"; key: string; title: string; from: string; to: string };

export const browserStatus = () => invoke<BrowserStatus>("browser_status");
export const setBrowserFill = (enabled: boolean) =>
  invoke<BrowserStatus>("set_browser_fill", { enabled });
export const unlinkBrowser = (id: string) => invoke<BrowserStatus>("unlink_browser", { id });
/** The question to show now; null while the vault is locked. */
export const browserRequest = () => invoke<BrowserRequest | null>("browser_request");
export const answerBrowserRequest = (key: string, accept: boolean) =>
  invoke<void>("answer_browser_request", { key, accept });
export const openExtensionFolder = () => invoke<void>("open_extension_folder");

/** A question arrived or was answered: ask for the current one, and for the linked browsers. */
export function onBrowserRequest(cb: () => void): Promise<() => void> {
  return listen("browser-request", () => cb());
}

export function onVaultLocked(cb: () => void): Promise<() => void> {
  return listen("vault-locked", () => cb());
}
