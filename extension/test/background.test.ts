import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBackground } from "../src/background-core";
import type { Answer, Request } from "../src/protocol";

const TOKEN = "a".repeat(64);
const PAGE = { url: "https://github.com/login", origin: "https://github.com", frameId: 0, tab: {} };
const OWN = { url: "chrome-extension://me/popup.html" };

/** A relay played by `answer`; "gone" means that its program stopped. */
function setup(answer: (request: Request) => Answer | "gone", token: string | null = TOKEN) {
  const seen: Request[] = [];
  const ports: { stop: () => void; closed: boolean }[] = [];
  const store = { token };
  const background = createBackground({
    connect: () => {
      let onMessage: (m: unknown) => void = () => {};
      let onDisconnect: () => void = () => {};
      const port = { stop: () => onDisconnect(), closed: false };
      ports.push(port);
      return {
        onMessage: { addListener: (cb: (m: unknown) => void) => (onMessage = cb) },
        onDisconnect: { addListener: (cb: () => void) => (onDisconnect = cb) },
        postMessage: (request: Request) => {
          seen.push(request);
          const reply = answer(request);
          queueMicrotask(() => (reply === "gone" ? onDisconnect() : onMessage(reply)));
        },
        disconnect: () => (port.closed = true),
      };
    },
    getToken: () => Promise.resolve(store.token),
    setToken: (next) => {
      store.token = next;
      return Promise.resolve();
    },
    browserName: "Chrome",
    ownUrl: "chrome-extension://me/",
  });
  return { background, seen, ports, store };
}

const accounts: Answer = {
  type: "accounts",
  accounts: [
    { id: "1", title: "GitHub", username: "jean", url: "https://github.com", exact: true },
  ],
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("messages of a page", () => {
  it("only_the_origin_given_by_the_browser_is_sent", async () => {
    const { background, seen } = setup(() => accounts);
    const lie = { type: "accounts", page: "https://bank.example" };
    expect(await background.handle(lie, PAGE)).toEqual(accounts);
    expect(seen).toEqual([{ type: "accounts", token: TOKEN, page: "https://github.com" }]);
  });

  it("messages_from_a_frame_are_ignored", async () => {
    const { background, seen } = setup(() => accounts);
    const senders = [
      { ...PAGE, frameId: 3 },
      { ...PAGE, origin: "null" },
      { url: "file:///C:/page.html", frameId: 0, tab: {} },
      {},
    ];
    for (const sender of senders) {
      expect(await background.handle({ type: "accounts" }, sender)).toBeNull();
      expect(await background.handle({ type: "fill", id: "1" }, sender)).toBeNull();
    }
    expect(seen).toEqual([]);
  });

  it("a_page_script_cannot_link_nor_read_the_status", async () => {
    const { background, seen } = setup(() => accounts);
    for (const type of ["link", "status", "link_state", "tab_accounts"]) {
      expect(await background.handle({ type, page: "https://bank.example" }, PAGE)).toBeNull();
    }
    expect(seen).toEqual([]);
  });

  it("fill_uses_the_origin_at_click_time", async () => {
    const { background, seen } = setup(() => ({ type: "error", code: "refused" }));
    await background.handle({ type: "accounts" }, PAGE);
    const moved = { ...PAGE, url: "https://evil.example/", origin: "https://evil.example" };
    await background.handle({ type: "fill", id: "1" }, moved);
    expect(seen[1]).toEqual({ type: "fill", token: TOKEN, page: "https://evil.example", id: "1" });
  });

  it("nothing_starts_before_the_browser_is_linked", async () => {
    const { background, ports } = setup(() => accounts, null);
    const answer = await background.handle({ type: "accounts" }, PAGE);
    expect(answer).toEqual({ type: "state", state: "unlinked" });
    expect(ports).toHaveLength(0);
  });
});

describe("relay", () => {
  it("reconnects_after_the_relay_stops", async () => {
    let first = true;
    const { background, ports } = setup(() => {
      if (ports.length === 1 && !first) return "gone";
      first = false;
      return accounts;
    });
    expect(await background.handle({ type: "accounts" }, PAGE)).toEqual(accounts);
    expect(await background.handle({ type: "accounts" }, PAGE)).toEqual(accounts);
    expect(ports).toHaveLength(2);
    // Stopped between two questions.
    ports[1].stop();
    expect(await background.handle({ type: "accounts" }, PAGE)).toEqual(accounts);
    expect(ports).toHaveLength(3);
  });

  it("a_relay_that_never_starts_is_reported_once", async () => {
    const { background, ports } = setup(() => "gone");
    const answer = await background.handle({ type: "status" }, OWN);
    expect(answer).toEqual({ type: "state", state: "missing" });
    expect(ports).toHaveLength(1);
  });

  it("the_port_closes_when_unused", async () => {
    const { background, ports } = setup(() => accounts);
    await background.handle({ type: "accounts" }, PAGE);
    vi.advanceTimersByTime(29_000);
    expect(ports[0].closed).toBe(false);
    vi.advanceTimersByTime(2_000);
    expect(ports[0].closed).toBe(true);
  });

  it("questions_wait_for_their_turn", async () => {
    const { background, seen } = setup((r) =>
      r.type === "accounts" ? accounts : { type: "confirm_in_cipher" },
    );
    const [a, b] = await Promise.all([
      background.handle({ type: "accounts" }, PAGE),
      background.handle({ type: "fill", id: "1" }, PAGE),
    ]);
    expect(a).toEqual(accounts);
    expect(b).toEqual({ type: "confirm_in_cipher" });
    expect(seen.map((r) => r.type)).toEqual(["accounts", "fill"]);
  });
});

describe("linking", () => {
  it("linking_shows_the_code_and_keeps_the_token", async () => {
    let accepted = false;
    const { background, seen, store } = setup((r) => {
      if (r.type === "link") return { type: "link_code", code: "123456" };
      return accepted ? { type: "linked", token: TOKEN } : { type: "link_waiting" };
    }, null);
    const shown = await background.handle({ type: "link" }, OWN);
    expect(shown).toEqual({ type: "link_code", code: "123456" });
    expect(seen[0]).toEqual({ type: "link", browser: "Chrome" });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(store.token).toBeNull();
    // The page showing the code may be opened again.
    expect(await background.handle({ type: "link_state" }, OWN)).toEqual(shown);
    accepted = true;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(store.token).toBe(TOKEN);
    // The token never reaches a page, not even ours.
    expect(await background.handle({ type: "link_state" }, OWN)).toEqual({ type: "linked" });
  });

  it("a_refused_link_stops_asking", async () => {
    const { background, seen } = setup(
      (r) => (r.type === "link" ? { type: "link_code", code: "123456" } : { type: "link_refused" }),
      null,
    );
    await background.handle({ type: "link" }, OWN);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await background.handle({ type: "link_state" }, OWN)).toEqual({ type: "link_refused" });
    expect(seen).toHaveLength(2);
  });

  it("a_removed_browser_forgets_its_token", async () => {
    const { background, store } = setup(() => ({ type: "state", state: "unlinked" }));
    await background.handle({ type: "accounts" }, PAGE);
    expect(store.token).toBeNull();
  });
});
