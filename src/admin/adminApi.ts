import { invoke } from "@tauri-apps/api/core";
import type { ApiError } from "../lib/api";

/** An email in the fake mailbox. */
export interface Mail {
  from: string;
  to: string;
  subject: string;
  body: string;
  link: string;
}

export type LinkPage = "valid" | "confirmed" | "used" | "expired" | "unknown";

/** Commands of the Rust `admin-test` feature. None returns or takes a vault secret. */
export const adminApi = {
  reset: (filled: boolean) => invoke<void>("admin_reset", { filled }),
  firstRun: () => invoke<void>("admin_first_run"),
  damage: () => invoke<void>("admin_damage"),
  autoLock: () => invoke<void>("admin_auto_lock"),
  errors: () => invoke<ApiError[]>("admin_errors"),
  openCredentials: () => invoke<void>("admin_open_credentials"),
  mailbox: () => invoke<Mail[]>("admin_mailbox"),
  /** `confirm` presses the button of the page behind the link. */
  openLink: (link: string, confirm: boolean) =>
    invoke<LinkPage>("admin_open_link", { link, confirm }),
  expireLinks: () => invoke<void>("admin_expire_links"),
  mailDown: (down: boolean) => invoke<void>("admin_mail_down", { down }),
  /** Skips the day before the key alone is accepted. Refused when no outage was met. */
  ageOutage: () => invoke<void>("admin_age_outage"),
};

export type AdminApi = typeof adminApi;
