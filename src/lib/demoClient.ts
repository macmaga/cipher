// In-memory client mimicking the Rust session rules, for tests and browser-only development.
// Holds fake passwords in plain memory: never use it with real data.
import type { ApiClient } from "./client";
import { isHttpUrl } from "./url";
import type {
  ApiError,
  ApiErrorCode,
  BrowserRequest,
  BrowserStatus,
  EntryDetail,
  EntryInput,
  EntrySummary,
  GeneratorOptions,
  HistoryStamp,
  Preferences,
  VaultStatus,
} from "./api";
import { AUTO_LOCK_CHOICES, CLIPBOARD_CLEAR_CHOICES } from "./api";

export interface DemoOptions {
  /** When given, a vault with this master password already exists (locked). */
  password?: string;
  /** Simulated latency per call, in ms (default 120). */
  delayMs?: number;
  /** Injectable clock in ms since epoch. */
  now?: () => number;
}

const MIN_PASSWORD_LENGTH = 8;
const HISTORY_LIMIT = 5;
const MAX_THROTTLE_MS = 30_000;

const MESSAGES: Record<string, string> = {
  no_vault: "Aucun coffre n’existe",
  already_exists: "Un coffre existe déjà",
  locked: "Le coffre est verrouillé",
  wrong_password: "Mot de passe incorrect ou coffre endommagé",
  wrong_recovery_key: "Clé de récupération incorrecte ou coffre endommagé",
  too_many_attempts: "Trop de tentatives, patientez avant de réessayer",
  password_too_short: "Le mot de passe maître doit contenir au moins 8 caractères",
  not_found: "Entrée introuvable",
  invalid_input: "Saisie invalide",
  clipboard_unavailable: "Impossible d’accéder au presse-papiers.",
  invalid_email: "Adresse email invalide",
  email_unavailable: "Impossible d’envoyer l’email pour le moment",
  email_link_required: "Ouvrez d’abord le lien reçu par email",
  invalid_file: "Fichier illisible ou non pris en charge",
  open_failed: "L’ouverture a échoué. Vérifiez votre navigateur par défaut.",
  export_failed: "Impossible d’écrire le fichier",
  export_in_vault_folder: "Choisissez un autre dossier que celui du coffre",
  browser_fill_failed: "Impossible de modifier le remplissage dans le navigateur",
  delete_failed: "Impossible de supprimer ce fichier. Supprimez-le vous-même.",
};

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!#$%&*+-=?@^_~.,:;()[]{}";
const AMBIGUOUS = new Set("0O1lI");
const SEPARATORS = { hyphen: "-", space: " ", period: ".", underscore: "_", comma: "," } as const;
// Demo only: the real list (EFF large, 7 776 words) lives in Rust.
const DEMO_WORDS = (
  "abri arbre balcon billet cactus canard cerise clavier colline dragon eclair fenetre " +
  "foret galet jardin lampe lune marais nuage orange pierre plume rivage sable tulipe " +
  "velo vitrine volcan zebre amande bambou cascade dune etoile falaise glacier horizon"
).split(" ");
const EFF_WORDS = 7776;
const DEMO_CLEAR_SECONDS = 30;

/** Uniform integer in [0, max) from crypto.getRandomValues (rejection sampling). */
function randomBelow(max: number): number {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return buf[0] % max;
}
const pick = <T>(items: ArrayLike<T>): T => items[randomBelow(items.length)];

function generateDemo(options: GeneratorOptions): { password: string; entropyBits: number } {
  if (options.mode === "random") {
    const { length } = options;
    if (!Number.isInteger(length) || length < 8 || length > 128) fail("invalid_input");
    const keep = (set: string) =>
      options.excludeAmbiguous ? [...set].filter((c) => !AMBIGUOUS.has(c)) : [...set];
    const sets = [
      options.lowercase ? keep(LOWER) : null,
      options.uppercase ? keep(UPPER) : null,
      options.digits ? keep(DIGITS) : null,
      options.symbols ? keep(SYMBOLS) : null,
    ].filter((s): s is string[] => s !== null);
    if (sets.length === 0) fail("invalid_input");
    const pool = sets.flat();
    for (;;) {
      const chars = Array.from({ length }, () => pick(pool));
      if (sets.every((set) => chars.some((c) => set.includes(c)))) {
        return { password: chars.join(""), entropyBits: length * Math.log2(pool.length) };
      }
    }
  }
  const { words, wordlist } = options;
  if (!Number.isInteger(words) || words < 4 || words > 10) fail("invalid_input");
  if (wordlist !== "eff_en" || !(options.separator in SEPARATORS)) fail("invalid_input");
  const parts = Array.from({ length: words }, () => {
    const w = pick(DEMO_WORDS);
    return options.capitalize ? w[0].toUpperCase() + w.slice(1) : w;
  });
  let entropyBits = words * Math.log2(EFF_WORDS);
  if (options.includeNumber) {
    parts[randomBelow(words)] += String(randomBelow(10));
    entropyBits += Math.log2(10) + Math.log2(words);
  }
  return { password: parts.join(SEPARATORS[options.separator]), entropyBits };
}

const KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const demoKey = () =>
  Array.from({ length: 8 }, () =>
    Array.from({ length: 4 }, () => pick(KEY_ALPHABET)).join(""),
  ).join("-");
/** Same tolerance as Rust: case, spaces, line breaks, any dash, zero-width marks, O/0, I/L/1. */
const normalizeKey = (text: string) =>
  text
    .replace(/[\s\p{Cc}\p{Cf}\p{Pd}\u2212]/gu, "")
    .toUpperCase()
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");

function fail(code: ApiErrorCode, retryAfterMs?: number): never {
  const err: ApiError = { code, message: MESSAGES[code] ?? "Une erreur est survenue" };
  if (retryAfterMs !== undefined) err.retryAfterMs = retryAfterMs;
  // Plain object on purpose: mirrors the serialized Tauri error shape.
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw err;
}

interface Stored {
  summary: EntrySummary;
  notes: string | null;
  text: string | null;
  password: string;
  history: HistoryStamp[];
}

export function createDemoClient(options: DemoOptions = {}): ApiClient {
  const delayMs = options.delayMs ?? 120;
  const now = options.now ?? (() => Date.now());

  let masterPassword: string | null = options.password ?? null;
  let status: VaultStatus = masterPassword === null ? "no_vault" : "locked";
  let failures = 0;
  let blockedUntil = 0;
  let recoveryKey: string | null = null;
  let pendingKey: string | null = null;
  let recoveryGrant = false;
  let chosen: "backup" | "csv" | null = null;
  /** Looks left before the export of the browser "appears". Null: nobody waits. */
  let looks: number | null = null;
  let nextId = 1;
  const entries = new Map<string, Stored>();
  const listeners = new Set<() => void>();
  let browserStatus: BrowserStatus = { enabled: false, browsers: [] };
  let browserRequest: BrowserRequest | null = null;
  const requestListeners = new Set<() => void>();
  let preferences: Preferences = {
    theme: "system",
    accent: "blue",
    background: "default",
    windowStyle: "opaque",
    windowButtons: "windows",
    closeBehavior: "quit",
    lockOnMinimize: false,
    autoLockMinutes: 5,
    clipboardClearSeconds: 30,
  };

  const wait = () =>
    delayMs > 0 ? new Promise<void>((r) => setTimeout(r, delayMs)) : Promise.resolve();

  async function call<T>(fn: () => T): Promise<T> {
    await wait();
    return fn();
  }

  const requireUnlocked = () => {
    if (status !== "unlocked") fail(masterPassword === null ? "no_vault" : "locked");
  };
  const find = (id: string): Stored => entries.get(id) ?? fail("not_found");

  function detail(s: Stored): EntryDetail {
    return {
      ...s.summary,
      tags: [...s.summary.tags],
      notes: s.notes,
      text: s.text,
      hasPassword: s.password !== "",
      passwordHistory: s.history.map((h) => ({ ...h })),
    };
  }

  const blank = (v: string) => (v === "" ? null : v);

  function build(id: string, input: EntryInput, prev?: Stored): Stored {
    const title = input.title.trim();
    if (title === "") fail("invalid_input");
    const t = now();
    const login = input.fields.type === "login";
    if (prev && (prev.summary.kind === "login") !== login) fail("invalid_input");
    const f = input.fields;
    let password = "";
    let history: HistoryStamp[] = [];
    if (prev) {
      password = prev.password;
      history = prev.history;
    }
    if (f.type === "login" && f.password !== undefined && f.password !== null) {
      if (prev && f.password !== prev.password) {
        if (prev.password !== "") {
          history = [{ changedAt: t }, ...history].slice(0, HISTORY_LIMIT);
        }
      }
      password = f.password;
    }
    return {
      summary: {
        id,
        kind: login ? "login" : "secure_note",
        title,
        url: f.type === "login" ? blank(f.url) : null,
        username: f.type === "login" ? blank(f.username) : null,
        favorite: input.favorite,
        tags: [...input.tags],
        folder: input.folder,
        createdAt: prev ? prev.summary.createdAt : t,
        updatedAt: t,
        deletedAt: prev ? prev.summary.deletedAt : null,
      },
      notes: f.type === "login" ? blank(f.notes) : null,
      text: f.type === "secure_note" ? f.text : null,
      password,
      history,
    };
  }

  /** Throttled check of a secret, like Rust. */
  function verify(ok: boolean, code: ApiErrorCode) {
    const t = now();
    if (t < blockedUntil) fail("too_many_attempts", blockedUntil - t);
    if (!ok) {
      failures += 1;
      blockedUntil = t + Math.min(2 ** (failures - 1) * 1000, MAX_THROTTLE_MS);
      fail(code);
    }
    failures = 0;
    blockedUntil = 0;
  }

  /** A new master password retires the recovery key and allows making another one. */
  function setMaster(password: string) {
    masterPassword = password;
    recoveryKey = null;
    pendingKey = null;
    recoveryGrant = true;
    status = "unlocked";
  }

  function lock() {
    if (status !== "unlocked") return;
    status = "locked";
    pendingKey = null;
    recoveryGrant = false;
    chosen = null;
    listeners.forEach((cb) => cb());
  }

  /** There is no real browser here: turning the option on plays the question it would ask. */
  function playBrowserRequest() {
    if (browserStatus.browsers.length === 0) {
      browserRequest = {
        kind: "link",
        key: `demo-${nextId++}`,
        name: "Chrome",
        code: "471093",
      };
    } else {
      const { summary } =
        [...entries.values()].find((e) => e.summary.url?.startsWith("https://")) ?? {};
      if (!summary?.url) return;
      browserRequest = {
        kind: "site",
        key: `demo-${nextId++}`,
        title: summary.title,
        from: summary.url,
        to: `https://connexion.${new URL(summary.url).host.replace(/^www\./, "")}`,
      };
    }
    requestListeners.forEach((cb) => cb());
  }

  return {
    vaultStatus: () => call(() => status),
    createVault: (password) =>
      call(() => {
        if (masterPassword !== null) fail("already_exists");
        if ([...password].length < MIN_PASSWORD_LENGTH) fail("password_too_short");
        setMaster(password);
      }),
    unlockVault: (password) =>
      call(() => {
        if (masterPassword === null) fail("no_vault");
        verify(password === masterPassword, "wrong_password");
        status = "unlocked";
      }),
    lockVault: () => call(lock),
    // Same rules and order as Rust: unlocked, length, throttle, current password.
    changeMasterPassword: (current, next) =>
      call(() => {
        requireUnlocked();
        if ([...next].length < MIN_PASSWORD_LENGTH) fail("password_too_short");
        verify(current === masterPassword, "wrong_password");
        setMaster(next);
      }),
    hasRecoveryKey: () => call(() => recoveryKey !== null),
    oldBackupsRemain: () => call(() => false),
    beginRecoveryKey: (current) =>
      call(() => {
        requireUnlocked();
        if (current !== null) verify(current === masterPassword, "wrong_password");
        else if (!recoveryGrant) fail("wrong_password");
        recoveryGrant = false;
        pendingKey = demoKey();
        return pendingKey;
      }),
    confirmRecoveryKey: (typed) =>
      call(() => {
        requireUnlocked();
        const whole = normalizeKey(pendingKey ?? "");
        const given = normalizeKey(typed);
        if (pendingKey === null || (given !== whole && given !== whole.slice(-8))) {
          fail("invalid_input");
        }
        recoveryKey = pendingKey;
        pendingKey = null;
      }),
    // Simulated: nothing is written to the real clipboard.
    copyRecoveryKey: () =>
      call(() => {
        requireUnlocked();
        if (pendingKey === null) fail("invalid_input");
        return { clearAfterSeconds: 60 };
      }),
    recoverVault: (key, next) =>
      call(() => {
        if (status !== "locked") fail("invalid_input");
        if ([...next].length < MIN_PASSWORD_LENGTH) fail("password_too_short");
        if (normalizeKey(key).length !== 32) fail("wrong_recovery_key");
        verify(
          recoveryKey !== null && normalizeKey(key) === normalizeKey(recoveryKey),
          "wrong_recovery_key",
        );
        setMaster(next);
      }),
    archiveVault: () =>
      call(() => {
        if (status !== "locked") fail("invalid_input");
        masterPassword = null;
        recoveryKey = null;
        entries.clear();
        failures = 0;
        blockedUntil = 0;
        status = "no_vault";
      }),
    // Like a release: no email service.
    emailStatus: () =>
      call(() => ({
        available: false,
        address: null,
        pending: null,
        resetConfirmed: false,
        keyAlone: false,
        keyAloneAt: null,
      })),
    sendVerificationEmail: () => call(() => fail("email_unavailable")),
    sendResetEmail: () => call(() => fail("email_unavailable")),
    // The demo vault is never damaged.
    openAutomaticBackup: (password) =>
      call(() => {
        if (status !== "locked") fail("invalid_input");
        verify(password === masterPassword, "wrong_password");
        status = "unlocked";
        return null;
      }),
    // Approximation: the demo has no backups, so this only re-locks an existing vault.
    restoreBackup: () =>
      call(() => {
        if (masterPassword === null) fail("no_vault");
        status = "locked";
      }),
    reportActivity: () => Promise.resolve(),
    listEntries: () =>
      call(() => {
        requireUnlocked();
        return [...entries.values()].map((s) => ({ ...s.summary, tags: [...s.summary.tags] }));
      }),
    getEntry: (id) =>
      call(() => {
        requireUnlocked();
        return detail(find(id));
      }),
    revealPassword: (id) =>
      call(() => {
        requireUnlocked();
        const s = find(id);
        if (s.summary.kind !== "login") fail("invalid_input");
        return s.password;
      }),
    createEntry: (input) =>
      call(() => {
        requireUnlocked();
        const id = `demo-${nextId++}`;
        const s = build(id, input);
        entries.set(id, s);
        return detail(s);
      }),
    updateEntry: (id, input) =>
      call(() => {
        requireUnlocked();
        const s = build(id, input, find(id));
        entries.set(id, s);
        return detail(s);
      }),
    duplicateEntry: (id) =>
      call(() => {
        requireUnlocked();
        const src = find(id);
        const newId = `demo-${nextId++}`;
        const t = now();
        const copy: Stored = {
          ...src,
          summary: {
            ...src.summary,
            id: newId,
            title: `${src.summary.title} (copie)`,
            tags: [...src.summary.tags],
            createdAt: t,
            updatedAt: t,
            deletedAt: null,
          },
          history: [],
        };
        entries.set(newId, copy);
        return detail(copy);
      }),
    trashEntry: (id) =>
      call(() => {
        requireUnlocked();
        const s = find(id);
        s.summary = { ...s.summary, deletedAt: now() };
      }),
    restoreEntry: (id) =>
      call(() => {
        requireUnlocked();
        const s = find(id);
        s.summary = { ...s.summary, deletedAt: null };
      }),
    deleteEntry: (id) =>
      call(() => {
        requireUnlocked();
        if (find(id).summary.deletedAt === null) fail("invalid_input");
        entries.delete(id);
      }),
    emptyTrash: () =>
      call(() => {
        requireUnlocked();
        let count = 0;
        for (const [id, s] of entries) {
          if (s.summary.deletedAt !== null) {
            entries.delete(id);
            count += 1;
          }
        }
        return count;
      }),
    generatePassword: (opts) => call(() => generateDemo(opts)),
    // Simulated: nothing is written to the real clipboard.
    copyEntryField: (id, field) =>
      call(() => {
        requireUnlocked();
        const s = find(id);
        if (s.summary.kind !== "login") fail("invalid_input");
        const value = field === "password" ? s.password : s.summary.username;
        if (value === null || value === "") fail("invalid_input");
        return { clearAfterSeconds: DEMO_CLEAR_SECONDS };
      }),
    copyGenerated: (text) =>
      call(() => {
        // Like Rust: copying a generated password does not touch the session.
        if (text === "") fail("invalid_input");
        return { clearAfterSeconds: DEMO_CLEAR_SECONDS };
      }),
    // Simulated: nothing is opened.
    // No file is read nor written: fixed names and contents.
    chooseBackup: () =>
      call(() => {
        if (status !== "unlocked" && status !== "no_vault") fail("locked");
        chosen = "backup";
        return "Cipher-sauvegarde.cipher";
      }),
    importBackup: (password) =>
      call(() => {
        requireUnlocked();
        if (chosen !== "backup") fail("invalid_input");
        verify(password === masterPassword, "wrong_password");
        chosen = null;
        return { added: 0, known: entries.size };
      }),
    openBackup: (password) =>
      call(() => {
        if (status !== "no_vault") fail("already_exists");
        if (chosen !== "backup") fail("invalid_input");
        verify([...password].length >= MIN_PASSWORD_LENGTH, "wrong_password");
        chosen = null;
        masterPassword = password;
        status = "unlocked";
      }),
    chooseCsv: () =>
      call(() => {
        requireUnlocked();
        chosen = "csv";
        return {
          fileName: "mots-de-passe.csv",
          source: "chrome" as const,
          newEntries: 1,
          duplicates: 2,
          rejected: [5],
        };
      }),
    importCsv: () =>
      call(() => {
        requireUnlocked();
        if (chosen !== "csv") fail("invalid_input");
        chosen = null;
        const id = `demo-${nextId++}`;
        const fields = {
          type: "login" as const,
          url: "https://importe.example",
          username: "alice",
          password: "exemple",
          notes: "",
        };
        entries.set(
          id,
          build(id, { title: "Élément importé", favorite: false, tags: [], folder: null, fields }),
        );
        return { added: 1, known: 2 };
      }),
    cancelImport: () =>
      call(() => {
        chosen = null;
        looks = null;
      }),
    openImportFolder: () => call(() => {}),
    deleteImportFile: () => call(requireUnlocked),
    exportBrowsers: () => call(() => ["chrome", "edge", "firefox"] as const).then((b) => [...b]),
    openBrowserExport: () =>
      call(() => {
        requireUnlocked();
        looks = 2;
      }),
    findBrowserExport: () =>
      call(() => {
        requireUnlocked();
        if (looks === null) return fail("not_found");
        if (--looks > 0) return null;
        looks = null;
        chosen = "csv";
        return {
          fileName: "Mots de passe.csv",
          source: "chrome" as const,
          newEntries: 1,
          duplicates: 2,
          rejected: [],
        };
      }),
    exportBackup: () =>
      call(() => {
        requireUnlocked();
        return "Cipher-sauvegarde.cipher";
      }),
    exportCsv: (password) =>
      call(() => {
        requireUnlocked();
        verify(password === masterPassword, "wrong_password");
        return "Cipher-export-en-clair.csv";
      }),
    openEntryUrl: (id) =>
      call(() => {
        requireUnlocked();
        if (!isHttpUrl(find(id).summary.url)) fail("invalid_input");
      }),
    // Simulated, like the Rust validation: nothing is persisted outside memory.
    getPreferences: () => call(() => ({ ...preferences })),
    updatePreferences: (patch) =>
      call(() => {
        const next = { ...preferences };
        for (const [key, value] of Object.entries(patch)) {
          if (value !== undefined) Object.assign(next, { [key]: value });
        }
        const enums: Record<string, readonly string[]> = {
          theme: ["system", "light", "dark"],
          accent: ["blue", "graphite", "green", "orange", "red", "pink", "teal"],
          background: ["default", "mist", "slate", "sand", "forest", "dawn"],
          windowButtons: ["windows", "apple"],
          closeBehavior: ["quit", "hide"],
        };
        for (const [key, allowed] of Object.entries(enums)) {
          if (!allowed.includes(next[key as keyof Preferences] as string)) fail("invalid_input");
        }
        if (typeof next.lockOnMinimize !== "boolean") fail("invalid_input");
        if (!(AUTO_LOCK_CHOICES as readonly number[]).includes(next.autoLockMinutes)) {
          fail("invalid_input");
        }
        if (!(CLIPBOARD_CLEAR_CHOICES as readonly number[]).includes(next.clipboardClearSeconds)) {
          fail("invalid_input");
        }
        preferences = next;
        return { ...preferences };
      }),
    appInfo: () => call(() => ({ name: "Cipher", version: "0.0.0-demo" })),
    vaultLocation: () =>
      call(() => "C:\\Utilisateurs\\exemple\\AppData\\Roaming\\com.macmaga.cipher"),
    openVaultFolder: () => call(() => undefined),
    openSourcePage: () => call(() => undefined),
    // A browser tab cannot be closed or hidden: lock like Rust does, then report it stayed shown.
    closeMainWindow: () =>
      call(() => {
        lock();
        return "shown" as const;
      }),
    browserStatus: () => call(() => structuredClone(browserStatus)),
    setBrowserFill: (enabled) =>
      call(() => {
        browserStatus = { ...browserStatus, enabled };
        browserRequest = null;
        if (enabled) playBrowserRequest();
        return structuredClone(browserStatus);
      }),
    unlinkBrowser: (id) =>
      call(() => {
        const browsers = browserStatus.browsers.filter((b) => b.id !== id);
        if (browsers.length === browserStatus.browsers.length) fail("not_found");
        browserStatus = { ...browserStatus, browsers };
        return structuredClone(browserStatus);
      }),
    browserRequest: () => call(() => (status === "unlocked" ? browserRequest : null)),
    answerBrowserRequest: (key, accept) =>
      call(() => {
        requireUnlocked();
        const asked = browserRequest;
        if (asked?.key !== key) fail("not_found");
        browserRequest = null;
        if (accept && asked.kind === "link") {
          const linked = { id: `demo-${nextId++}`, name: asked.name, linkedAt: now() };
          browserStatus = { ...browserStatus, browsers: [...browserStatus.browsers, linked] };
        } else if (accept && asked.kind === "site") {
          const entry = [...entries.values()].find((e) => e.summary.title === asked.title);
          if (entry) entry.summary = { ...entry.summary, url: asked.to, updatedAt: now() };
        }
        requestListeners.forEach((cb) => cb());
      }),
    openExtensionFolder: () => call(() => undefined),
    onBrowserRequest: (cb) => {
      requestListeners.add(cb);
      return Promise.resolve(() => {
        requestListeners.delete(cb);
      });
    },
    onVaultLocked: (cb) => {
      listeners.add(cb);
      return Promise.resolve(() => {
        listeners.delete(cb);
      });
    },
  };
}

const login = (
  title: string,
  url: string,
  username: string,
  password: string,
  extra: Partial<EntryInput> = {},
): EntryInput => ({
  title,
  favorite: false,
  tags: [],
  folder: null,
  fields: { type: "login", url, username, password, notes: "" },
  ...extra,
});

/** Fills an unlocked demo vault with fictitious entries. */
export async function seedDemoEntries(client: ApiClient): Promise<void> {
  const inputs: EntryInput[] = [
    login("Banque (exemple)", "https://banque.example", "jean.dupont", "demo-banque-1", {
      favorite: true,
      tags: ["finance"],
    }),
    login("Messagerie (exemple)", "https://mail.example", "jean@example.org", "demo-mail-1", {
      favorite: true,
      tags: ["perso"],
    }),
    login("Achats en ligne (exemple)", "https://boutique.example", "jean_d", "demo-shop-1", {
      tags: ["achats"],
    }),
    login("Réseau social (exemple)", "https://social.example", "jdupont", "demo-social-1", {
      tags: ["perso"],
    }),
    login("Streaming (exemple)", "https://stream.example", "famille", "demo-stream-1"),
    login("Impôts (exemple)", "https://impots.example", "0123456789", "demo-tax-1", {
      tags: ["finance", "admin"],
    }),
    {
      title: "Portail (exemple)",
      favorite: false,
      tags: ["maison"],
      folder: null,
      fields: { type: "secure_note", text: "Code d’exemple : 1234 (fictif)" },
    },
    {
      title: "Wi-Fi invités (exemple)",
      favorite: false,
      tags: ["maison"],
      folder: null,
      fields: { type: "secure_note", text: "Réseau : Invites\nClé : fictive-0000" },
    },
  ];
  for (const input of inputs) await client.createEntry(input);
}

/**
 * Builds the browser-only demo for a `?demo=` mode: "new" (no vault, onboarding),
 * "locked" (seeded vault behind `password`), "big" (5,000 more entries), anything else unlocked and seeded.
 */
export async function startDemo(
  mode: string | null,
  password: string,
  delayMs?: number,
): Promise<ApiClient> {
  if (mode === "new") return createDemoClient({ delayMs });
  const client = createDemoClient({ delayMs: mode === "big" ? 0 : delayMs });
  await client.createVault(password);
  await seedDemoEntries(client);
  if (mode === "big") {
    for (let i = 1; i <= 5000; i++) {
      const title = `Site ${String((i * 7919) % 5000).padStart(4, "0")} (exemple)`;
      const tags = i % 5 === 0 ? [`lot ${i % 40}`] : [];
      await client.createEntry(login(title, "https://site.example", `user${i}`, "demo", { tags }));
    }
  }
  if (mode === "locked") await client.lockVault();
  return client;
}
