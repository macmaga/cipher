import { describe, expect, it, vi } from "vitest";
import type { EntryInput } from "./api";
import { createDemoClient, seedDemoEntries, startDemo } from "./demoClient";

const login = (title: string, password = "pw-1"): EntryInput => ({
  title,
  favorite: false,
  tags: [],
  folder: null,
  fields: { type: "login", url: "https://a.example", username: "me", password, notes: "" },
});

async function code(p: Promise<unknown>): Promise<{ code: string; retryAfterMs?: number }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; retryAfterMs?: number };
  }
  throw new Error("expected rejection");
}

async function unlocked(clock = { t: 1000 }) {
  const c = createDemoClient({ delayMs: 0, now: () => clock.t });
  await c.createVault("password-1");
  await c.unlockVault("password-1");
  return c;
}

describe("demoClient", () => {
  it("demo_browser_requests", async () => {
    const c = await unlocked();
    await c.createEntry(login("A"));
    const heard = vi.fn();
    const stop = await c.onBrowserRequest(heard);
    // Turned on: a browser asks to be linked. Never while locked.
    expect((await c.setBrowserFill(true)).browsers).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(1);
    await c.lockVault();
    expect(await c.browserRequest()).toBeNull();
    expect((await code(c.answerBrowserRequest("x", true))).code).toBe("locked");
    await c.unlockVault("password-1");
    const link = await c.browserRequest();
    expect(link).toMatchObject({ kind: "link", name: "Chrome" });
    expect((await code(c.answerBrowserRequest("other", true))).code).toBe("not_found");
    await c.answerBrowserRequest(link!.key, true);
    const { browsers } = await c.browserStatus();
    expect(browsers).toHaveLength(1);
    // Turned on again: it asks for a change of address.
    await c.setBrowserFill(true);
    const site = await c.browserRequest();
    expect(site).toMatchObject({ kind: "site", title: "A", from: "https://a.example" });
    await c.answerBrowserRequest(site!.key, true);
    expect((await c.listEntries())[0].url).toBe("https://connexion.a.example");
    expect((await c.unlinkBrowser(browsers[0].id)).browsers).toEqual([]);
    await c.setBrowserFill(true);
    expect((await c.setBrowserFill(false)).enabled).toBe(false);
    expect(await c.browserRequest()).toBeNull();
    stop();
  });

  it("demo_enforces_min_length", async () => {
    const c = createDemoClient({ delayMs: 0 });
    expect(await c.vaultStatus()).toBe("no_vault");
    expect((await code(c.unlockVault("whatever1"))).code).toBe("no_vault");
    expect((await code(c.createVault("short"))).code).toBe("password_too_short");
    await c.createVault("12345678");
    expect((await code(c.createVault("12345678"))).code).toBe("already_exists");
    expect(await c.vaultStatus()).toBe("unlocked");
  });

  it("demo_wrong_password_then_throttle", async () => {
    const clock = { t: 0 };
    const c = createDemoClient({ delayMs: 0, now: () => clock.t });
    await c.createVault("password-1");
    await c.lockVault();
    expect(await c.vaultStatus()).toBe("locked");
    const e1 = await code(c.unlockVault("nope-nope"));
    expect(e1.code).toBe("wrong_password");
    expect(e1).toMatchObject({ message: "Mot de passe incorrect ou coffre endommagé" });
    // 1 failure: next attempt refused for 1 s
    const t1 = await code(c.unlockVault("password-1"));
    expect(t1.code).toBe("too_many_attempts");
    expect(t1.retryAfterMs).toBe(1000);
    clock.t += 1000;
    expect((await code(c.unlockVault("nope-nope"))).code).toBe("wrong_password");
    const t2 = await code(c.unlockVault("password-1"));
    expect(t2.retryAfterMs).toBe(2000);
    clock.t += 2000;
    await code(c.unlockVault("nope-nope"));
    expect((await code(c.unlockVault("password-1"))).retryAfterMs).toBe(4000);
    clock.t += 4000;
    await c.unlockVault("password-1");
    expect(await c.vaultStatus()).toBe("unlocked");
    // success resets the counter
    await c.lockVault();
    await code(c.unlockVault("nope-nope"));
    expect((await code(c.unlockVault("password-1"))).retryAfterMs).toBe(1000);
  });

  it("demo_throttle_caps_at_30_seconds", async () => {
    const clock = { t: 0 };
    const c = createDemoClient({ delayMs: 0, now: () => clock.t });
    await c.createVault("password-1");
    await c.lockVault();
    let last = 0;
    for (let i = 0; i < 8; i++) {
      await code(c.unlockVault("nope-nope"));
      last = (await code(c.unlockVault("password-1"))).retryAfterMs ?? 0;
      clock.t += last;
    }
    expect(last).toBe(30000);
  });

  it("demo_crud_and_trash", async () => {
    const c = await unlocked();
    const a = await c.createEntry(login("A"));
    const note = await c.createEntry({
      title: "N",
      favorite: false,
      tags: [],
      folder: null,
      fields: { type: "secure_note", text: "hello" },
    });
    expect((await c.listEntries()).length).toBe(2);
    expect(a.hasPassword).toBe(true);
    expect(await c.revealPassword(a.id)).toBe("pw-1");
    expect((await code(c.revealPassword(note.id))).code).toBe("invalid_input");
    expect((await code(c.getEntry("nope"))).code).toBe("not_found");
    expect((await code(c.createEntry(login("  ")))).code).toBe("invalid_input");
    expect(
      (
        await code(
          c.updateEntry(a.id, { ...login("A"), fields: { type: "secure_note", text: "" } }),
        )
      ).code,
    ).toBe("invalid_input");

    const upd = await c.updateEntry(a.id, { ...login("A2"), favorite: true });
    expect(upd.title).toBe("A2");
    const dup = await c.duplicateEntry(a.id);
    expect(dup.id).not.toBe(a.id);
    expect(dup.title).toBe("A2 (copie)");
    expect(dup.passwordHistory).toEqual([]);
    expect(await c.revealPassword(dup.id)).toBe("pw-1");

    expect((await code(c.deleteEntry(a.id))).code).toBe("invalid_input");
    await c.trashEntry(a.id);
    expect((await c.getEntry(a.id)).deletedAt).not.toBeNull();
    await c.restoreEntry(a.id);
    expect((await c.getEntry(a.id)).deletedAt).toBeNull();
    await c.trashEntry(a.id);
    await c.trashEntry(dup.id);
    expect(await c.emptyTrash()).toBe(2);
    expect((await code(c.getEntry(a.id))).code).toBe("not_found");
    await c.trashEntry(note.id);
    await c.deleteEntry(note.id);
    expect(await c.listEntries()).toEqual([]);
  });

  it("demo_history_limited_to_five", async () => {
    const c = await unlocked();
    const e = await c.createEntry(login("A", "p0"));
    for (let i = 1; i <= 7; i++) {
      await c.updateEntry(e.id, login("A", `p${i}`));
    }
    const d = await c.getEntry(e.id);
    expect(d.passwordHistory.length).toBe(5);
    expect(Object.keys(d.passwordHistory[0])).toEqual(["changedAt"]);
    // null keeps the password, same password does not add history
    await c.updateEntry(e.id, {
      ...login("A"),
      fields: { type: "login", url: "", username: "", password: null, notes: "" },
    });
    expect(await c.revealPassword(e.id)).toBe("p7");
    expect((await c.getEntry(e.id)).passwordHistory.length).toBe(5);
  });

  it("demo_locked_operations_and_event", async () => {
    const c = createDemoClient({ delayMs: 0 });
    await c.createVault("password-1");
    const cb = vi.fn();
    const unlisten = await c.onVaultLocked(cb);
    await c.lockVault();
    expect(cb).toHaveBeenCalledTimes(1);
    expect((await code(c.listEntries())).code).toBe("locked");
    expect((await code(c.createEntry(login("A")))).code).toBe("locked");
    await c.unlockVault("password-1");
    unlisten();
    await c.lockVault();
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("demo_seed_entries", async () => {
    const c = createDemoClient({ delayMs: 0 });
    await c.createVault("password-1");
    await seedDemoEntries(c);
    const list = await c.listEntries();
    expect(list.length).toBeGreaterThanOrEqual(8);
    expect(list.some((e) => e.title === "Banque (exemple)")).toBe(true);
    // Obviously fictitious, but with varied initials so the avatars differ.
    expect(list.every((e) => e.title.endsWith("(exemple)"))).toBe(true);
    expect(new Set(list.map((e) => e.title[0])).size).toBe(list.length);
  });
});

describe("startDemo", () => {
  const PW = "demo-pass-123";

  it("new_starts_without_a_vault", async () => {
    const c = await startDemo("new", PW, 0);
    expect(await c.vaultStatus()).toBe("no_vault");
  });

  it("locked_starts_locked_with_seed_data_behind_the_password", async () => {
    const c = await startDemo("locked", PW, 0);
    expect(await c.vaultStatus()).toBe("locked");
    await c.unlockVault(PW);
    expect((await c.listEntries()).length).toBeGreaterThanOrEqual(8);
  });

  it("default_starts_unlocked_with_seed_data", async () => {
    for (const mode of [null, "unknown"]) {
      const c = await startDemo(mode, PW, 0);
      expect(await c.vaultStatus()).toBe("unlocked");
      expect((await c.listEntries()).length).toBeGreaterThanOrEqual(8);
    }
  });
});

describe("demo generator", () => {
  const random = {
    mode: "random",
    length: 20,
    lowercase: true,
    uppercase: true,
    digits: true,
    symbols: true,
    excludeAmbiguous: true,
  } as const;
  const phrase = {
    mode: "passphrase",
    words: 5,
    separator: "hyphen",
    capitalize: false,
    includeNumber: false,
    wordlist: "eff_en",
  } as const;

  it("demo_generate_respects_bounds", async () => {
    const c = await unlocked();
    for (const length of [8, 20, 128]) {
      const { password, entropyBits } = await c.generatePassword({ ...random, length });
      expect(password).toHaveLength(length);
      expect(password).not.toMatch(/[0O1lI]/);
      expect(password).toMatch(/[a-z]/);
      expect(password).toMatch(/[A-Z]/);
      expect(password).toMatch(/[0-9]/);
      expect(password).toMatch(/[^a-zA-Z0-9]/);
      expect(entropyBits).toBeGreaterThan(0);
    }
    for (const words of [4, 10]) {
      const { password } = await c.generatePassword({ ...phrase, words });
      expect(password.split("-")).toHaveLength(words);
    }
    for (const bad of [
      { ...random, length: 7 },
      { ...random, length: 129 },
      { ...random, lowercase: false, uppercase: false, digits: false, symbols: false },
      { ...phrase, words: 3 },
      { ...phrase, words: 11 },
    ]) {
      expect((await code(c.generatePassword(bad))).code).toBe("invalid_input");
    }
  });

  it("demo_copy_and_open_are_simulated", async () => {
    const c = await unlocked();
    const e = await c.createEntry(login("A"));
    expect(await c.copyEntryField(e.id, "password")).toEqual({ clearAfterSeconds: 30 });
    expect(await c.copyGenerated("x")).toEqual({ clearAfterSeconds: 30 });
    await c.openEntryUrl(e.id);
  });

  it("demo_copy_generated_does_not_require_unlocked_session", async () => {
    const c = createDemoClient({ password: "password-1", delayMs: 0 });
    expect(await c.vaultStatus()).toBe("locked");
    expect(await c.copyGenerated("x")).toEqual({ clearAfterSeconds: 30 });
  });
});

describe("demoClient preferences", () => {
  it("demo_preferences_roundtrip", async () => {
    const c = createDemoClient({ delayMs: 0 });
    const defaults = await c.getPreferences();
    expect(defaults).toMatchObject({
      theme: "system",
      accent: "blue",
      background: "default",
      windowButtons: "windows",
      closeBehavior: "quit",
      lockOnMinimize: false,
      autoLockMinutes: 5,
      clipboardClearSeconds: 30,
    });
    const next = await c.updatePreferences({ theme: "dark", autoLockMinutes: 15 });
    expect(next.theme).toBe("dark");
    expect(next.accent).toBe("blue");
    expect(await c.getPreferences()).toEqual(next);
    expect((await code(c.updatePreferences({ autoLockMinutes: 3 }))).code).toBe("invalid_input");
    expect((await code(c.updatePreferences({ clipboardClearSeconds: 45 }))).code).toBe(
      "invalid_input",
    );
    expect((await c.getPreferences()).autoLockMinutes).toBe(15);
    expect(await c.appInfo()).toMatchObject({ name: expect.any(String) as string });
    expect(await c.vaultLocation()).toContain("com.macmaga.cipher");
    await c.openVaultFolder();
    await c.openSourcePage();
  });
});
