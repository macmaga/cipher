// In-memory client mimicking the Rust session rules, for tests and browser-only development.
// Holds fake passwords in plain memory: never use it with real data.
import type { ApiClient } from "./client";
import type {
  ApiError,
  ApiErrorCode,
  EntryDetail,
  EntryInput,
  EntrySummary,
  HistoryStamp,
  VaultStatus,
} from "./api";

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
  too_many_attempts: "Trop de tentatives, patientez avant de réessayer",
  password_too_short: "Le mot de passe maître doit contenir au moins 8 caractères",
  not_found: "Entrée introuvable",
  invalid_input: "Saisie invalide",
};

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
  let nextId = 1;
  const entries = new Map<string, Stored>();
  const listeners = new Set<() => void>();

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

  function lock() {
    if (status !== "unlocked") return;
    status = "locked";
    listeners.forEach((cb) => cb());
  }

  return {
    vaultStatus: () => call(() => status),
    createVault: (password) =>
      call(() => {
        if (masterPassword !== null) fail("already_exists");
        if ([...password].length < MIN_PASSWORD_LENGTH) fail("password_too_short");
        masterPassword = password;
        status = "unlocked";
      }),
    unlockVault: (password) =>
      call(() => {
        if (masterPassword === null) fail("no_vault");
        const t = now();
        if (t < blockedUntil) fail("too_many_attempts", blockedUntil - t);
        if (password !== masterPassword) {
          failures += 1;
          blockedUntil = t + Math.min(2 ** (failures - 1) * 1000, MAX_THROTTLE_MS);
          fail("wrong_password");
        }
        failures = 0;
        blockedUntil = 0;
        status = "unlocked";
      }),
    lockVault: () => call(lock),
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
 * "locked" (seeded vault behind `password`), anything else unlocked and seeded.
 */
export async function startDemo(
  mode: string | null,
  password: string,
  delayMs?: number,
): Promise<ApiClient> {
  if (mode === "new") return createDemoClient({ delayMs });
  const client = createDemoClient({ delayMs });
  await client.createVault(password);
  await seedDemoEntries(client);
  if (mode === "locked") await client.lockVault();
  return client;
}
