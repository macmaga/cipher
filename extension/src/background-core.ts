// Talks to the relay for the pages and the toolbar window. Keeps the token, never a password.
import type { Answer, OwnMessage, PageMessage, Request } from "./protocol";

/** The part of `chrome.runtime.Port` used here. */
export interface RelayPort {
  onMessage: { addListener: (cb: (message: unknown) => void) => void };
  onDisconnect: { addListener: (cb: () => void) => void };
  postMessage: (message: Request) => void;
  disconnect: () => void;
}

/** Who sent a message, as told by the browser. */
export interface Sender {
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: unknown;
}

export interface BackgroundDeps {
  connect: () => RelayPort;
  getToken: () => Promise<string | null>;
  setToken: (token: string | null) => Promise<void>;
  browserName: string;
  /** Address of the extension's own pages. */
  ownUrl: string;
}

const IDLE_MS = 30_000;
/** Cipher may be busy for a second or two; longer, something is wrong. */
const ANSWER_MS = 15_000;
const LINK_POLL_MS = 1_000;

const state = (name: "closed" | "missing" | "unlinked"): Answer => ({ type: "state", state: name });

/** One question at a time: answers carry no number. */
function createRelay(connect: () => RelayPort) {
  let port: RelayPort | null = null;
  let answered: ((answer: Answer | null) => void) | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let last: Promise<unknown> = Promise.resolve();

  function close() {
    port?.disconnect();
    port = null;
  }

  function open(): RelayPort {
    const opened = connect();
    opened.onMessage.addListener((message) => answered?.(message as Answer));
    opened.onDisconnect.addListener(() => {
      if (port !== opened) return;
      port = null;
      answered?.(null);
    });
    return opened;
  }

  /** `null` when the relay stopped instead of answering. */
  async function exchange(to: RelayPort, request: Request): Promise<Answer | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = new Promise<Answer | null>((resolve) => {
      answered = resolve;
      timer = setTimeout(() => {
        close();
        resolve(state("closed"));
      }, ANSWER_MS);
    });
    try {
      to.postMessage(request);
      return await answer;
    } catch {
      port = null;
      return null;
    } finally {
      answered = null;
      clearTimeout(timer);
    }
  }

  async function run(request: Request): Promise<Answer> {
    clearTimeout(idle);
    // A relay left from before may be gone (Cipher updated): tried once more with a new one.
    const kept = port !== null;
    port ??= open();
    let answer = await exchange(port, request);
    if (answer === null && kept) {
      port ??= open();
      answer = await exchange(port, request);
    }
    if (port !== null) idle = setTimeout(close, IDLE_MS);
    return answer ?? state("missing");
  }

  return (request: Request): Promise<Answer> => {
    const next = last.then(() => run(request));
    last = next.catch(() => {});
    return next;
  };
}

/** The address of a main page, never of a frame nor of a page without a real address. */
function pageOrigin(sender: Sender): string | null {
  if (sender.tab === undefined || sender.frameId !== 0) return null;
  const url = URL.parse(sender.origin ?? sender.url ?? "");
  return url?.protocol === "https:" || url?.protocol === "http:" ? url.origin : null;
}

export function createBackground(deps: BackgroundDeps) {
  const ask = createRelay(deps.connect);
  /** The link being asked, or how the last one ended. */
  let link: Answer = state("unlinked");
  let linking = false;

  /** Asks with the token of this browser; a token Cipher no longer knows is forgotten. */
  async function askLinked(make: (token: string) => Request): Promise<Answer> {
    const token = await deps.getToken();
    if (token === null) return state("unlinked");
    const answer = await ask(make(token));
    if (answer.type === "state" && answer.state === "unlinked") await deps.setToken(null);
    return answer;
  }

  async function startLink(): Promise<Answer> {
    if (linking) return link;
    linking = true;
    link = await ask({ type: "link", browser: deps.browserName });
    if (link.type === "link_code") void followLink();
    else linking = false;
    return link;
  }

  /** Until the user answers in Cipher, which also ends the request after two minutes. */
  async function followLink() {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, LINK_POLL_MS));
      const answer = await ask({ type: "link_status" });
      if (answer.type === "link_waiting") continue;
      if (answer.type === "linked" && answer.token !== undefined) {
        await deps.setToken(answer.token);
        link = { type: "linked" };
      } else {
        link = { type: "link_refused" };
      }
      linking = false;
      return;
    }
  }

  async function ownMessage(message: OwnMessage): Promise<Answer | null> {
    switch (message.type) {
      case "status": {
        const token = await deps.getToken();
        return token === null
          ? ask({ type: "hello" })
          : askLinked((t) => ({ type: "hello", token: t }));
      }
      case "tab_accounts":
        return askLinked((token) => ({ type: "accounts", token, page: message.page }));
      case "link":
        return startLink();
      case "link_state":
        return link;
      case "open":
        return ask({ type: "open" });
      default:
        return null;
    }
  }

  async function pageMessage(message: PageMessage, page: string): Promise<Answer | null> {
    switch (message.type) {
      case "accounts":
        return askLinked((token) => ({ type: "accounts", token, page }));
      case "fill":
        return askLinked((token) => ({ type: "fill", token, page, id: message.id }));
      case "open":
        return ask({ type: "open" });
      default:
        return null;
    }
  }

  return {
    handle(message: unknown, sender: Sender): Promise<Answer | null> {
      if (typeof message !== "object" || message === null) return Promise.resolve(null);
      if (sender.url?.startsWith(deps.ownUrl)) return ownMessage(message as OwnMessage);
      const page = pageOrigin(sender);
      return page === null ? Promise.resolve(null) : pageMessage(message as PageMessage, page);
    },
  };
}
