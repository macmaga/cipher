import { vi } from "vitest";
import type { EmailStatus } from "../lib/api";
import type { ApiClient } from "../lib/client";

/** Gives a demo client an email service; `openLink` does what the emailed link does. */
export function withEmail(client: ApiClient, address: string | null = null) {
  let status: EmailStatus = { available: true, address, pending: null, resetConfirmed: false };
  let typed = "";
  vi.spyOn(client, "emailStatus").mockImplementation(() => Promise.resolve(status));
  const verify = vi.spyOn(client, "sendVerificationEmail").mockImplementation((to) => {
    typed = to;
    status = {
      ...status,
      pending: { purpose: "verify", address: "m…@exemple.com", expired: false },
    };
    return Promise.resolve();
  });
  const reset = vi.spyOn(client, "sendResetEmail").mockImplementation(() => {
    status = {
      ...status,
      resetConfirmed: false,
      pending: { purpose: "reset", address: address ?? "", expired: false },
    };
    return Promise.resolve();
  });
  return {
    verify,
    reset,
    openLink: () => {
      const wasReset = status.pending?.purpose === "reset";
      status = {
        ...status,
        address: wasReset ? status.address : typed,
        pending: null,
        resetConfirmed: wasReset,
      };
    },
    expireLink: () => {
      if (status.pending) status = { ...status, pending: { ...status.pending, expired: true } };
    },
  };
}
