import { invoke } from "@tauri-apps/api/core";
import type { ApiError } from "../lib/api";

/** Commands of the Rust `admin-test` feature. No command returns or takes a secret. */
export const adminApi = {
  reset: (filled: boolean) => invoke<void>("admin_reset", { filled }),
  firstRun: () => invoke<void>("admin_first_run"),
  autoLock: () => invoke<void>("admin_auto_lock"),
  errors: () => invoke<ApiError[]>("admin_errors"),
  openCredentials: () => invoke<void>("admin_open_credentials"),
};

export type AdminApi = typeof adminApi;
