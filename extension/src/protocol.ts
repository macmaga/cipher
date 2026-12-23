// Messages with the relay (same as `src-tauri/src/browser/protocol.rs`) and inside the extension.

export type Request =
  | { type: "hello"; token?: string }
  | { type: "link"; browser: string }
  | { type: "link_status" }
  | { type: "accounts"; token: string; page: string }
  | { type: "fill"; token: string; page: string; id: string }
  | { type: "open" };

export interface Account {
  id: string;
  title: string;
  username: string;
  url: string;
  /** Saved for this very address: can be filled at once. */
  exact: boolean;
}

/** `missing`: the browser finds no relay (Cipher not installed, or the option is off). */
export type State = "closed" | "unlinked" | "locked" | "ready" | "missing";

export type Answer =
  | { type: "state"; state: State }
  | { type: "link_code"; code: string }
  | { type: "link_waiting" }
  | { type: "link_refused" }
  | { type: "linked"; token?: string }
  | { type: "accounts"; accounts: Account[] }
  | { type: "credentials"; username: string; password: string }
  | { type: "confirm_in_cipher" }
  | { type: "error"; code: "refused" | "too_many" }
  | { type: "opened" };

/** What a web page (its content script) may ask. The address is never part of it. */
export type PageMessage = { type: "accounts" } | { type: "fill"; id: string } | { type: "open" };

/** What the toolbar window and the link page may ask. */
export type OwnMessage =
  | { type: "status" }
  | { type: "tab_accounts"; page: string }
  | { type: "link" }
  | { type: "link_state" }
  | { type: "open" };

export type Send<M> = (message: M) => Promise<Answer | null>;

/** The toolbar asks the page to fill an account. */
export interface FillTab {
  type: "fill_from_toolbar";
  id: string;
}

export type FillResult =
  | "filled"
  | "no_field"
  /** The page was opened before the extension was installed. */
  | "no_script"
  | "confirm_in_cipher"
  | "too_many"
  | "refused"
  | "locked"
  | "closed";
