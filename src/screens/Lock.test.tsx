import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import type { ApiClient } from "../lib/client";
import { Lock } from "./Lock";

const PASSWORD = "correct-horse-battery";

function setup(client: ApiClient) {
  const onUnlocked = vi.fn();
  render(
    <ClientProvider client={client}>
      <Lock onUnlocked={onUnlocked} />
    </ClientProvider>,
  );
  const user = userEvent.setup();
  return { onUnlocked, user };
}

const field = () => screen.getByLabelText("Mot de passe maître");
const submit = () => screen.getByRole("button", { name: "Déverrouiller" });

async function attempt(value: string) {
  fireEvent.change(field(), { target: { value } });
  fireEvent.click(submit());
  await act(() => vi.advanceTimersByTimeAsync(0));
}

// Mirrors the serialized Tauri error shape (a plain object, not an Error).
function rejectWith(value: object): Promise<never> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(value);
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Lock", () => {
  it("unlock_success_calls_on_unlocked", async () => {
    const { onUnlocked, user } = setup(createDemoClient({ password: PASSWORD }));
    expect(field()).toHaveFocus();
    await user.type(field(), PASSWORD);
    await user.click(submit());
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
  });

  it("password_changed_notice_is_shown_only_when_asked", () => {
    const client = createDemoClient({ password: PASSWORD });
    const { unmount } = render(
      <ClientProvider client={client}>
        <Lock onUnlocked={() => {}} passwordChanged />
      </ClientProvider>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Mot de passe maître modifié. Déverrouillez avec le nouveau.",
    );
    unmount();
    setup(client);
    expect(screen.queryByText(/Déverrouillez avec le nouveau/)).toBeNull();
  });

  it("enter_submits", async () => {
    const { onUnlocked, user } = setup(createDemoClient({ password: PASSWORD }));
    await user.type(field(), `${PASSWORD}{Enter}`);
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
  });

  it("unlock_submits_once_while_pending", async () => {
    const client = createDemoClient({ password: PASSWORD, delayMs: 0 });
    const realUnlock = client.unlockVault;
    // The test decides when the pending unlock settles: no race with a timer.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const spy = vi.spyOn(client, "unlockVault").mockImplementation(async (value) => {
      await gate;
      return realUnlock(value);
    });
    const { onUnlocked, user } = setup(client);
    await user.type(field(), PASSWORD);
    await user.keyboard("{Enter}{Enter}");
    expect(submit()).toBeDisabled();
    expect(onUnlocked).not.toHaveBeenCalled();
    await act(async () => {
      release();
      await gate;
    });
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("wrong_password_shakes_and_clears", async () => {
    const { onUnlocked, user } = setup(createDemoClient({ password: PASSWORD }));
    await user.type(field(), "nope{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/incorrect/i);
    expect(field()).toHaveValue("");
    expect(screen.getByTestId("lock-card")).toHaveAttribute("data-shake", "true");
    expect(onUnlocked).not.toHaveBeenCalled();
  });

  it("throttle_shows_countdown_and_disables", async () => {
    vi.useFakeTimers();
    const clock = 1_000_000;
    const client = createDemoClient({ password: PASSWORD, now: () => clock, delayMs: 0 });
    setup(client);
    await attempt("bad");
    await attempt("bad");
    // first failure blocks for 1 s; the second attempt is refused with a countdown
    expect(screen.getByText("Réessayez dans 1 s")).toBeInTheDocument();
    expect(field()).toBeDisabled();
    expect(submit()).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByText(/Réessayez dans/)).not.toBeInTheDocument();
    expect(field()).toBeEnabled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("too_many_attempts_on_first_call_counts_down_without_shake", async () => {
    vi.useFakeTimers();
    const base = createDemoClient({ password: PASSWORD, delayMs: 0 });
    const client: ApiClient = {
      ...base,
      unlockVault: () =>
        rejectWith({
          code: "too_many_attempts",
          message: "Trop de tentatives",
          retryAfterMs: 2500,
        }),
    };
    setup(client);
    await attempt("whatever");
    expect(screen.getByText("Réessayez dans 3 s")).toBeInTheDocument();
    expect(screen.getByTestId("lock-card")).not.toHaveAttribute("data-shake");
  });

  it("too_many_attempts_without_delay_still_counts_down", async () => {
    vi.useFakeTimers();
    const base = createDemoClient({ password: PASSWORD, delayMs: 0 });
    const client: ApiClient = {
      ...base,
      unlockVault: () => rejectWith({ code: "too_many_attempts", message: "Trop" }),
    };
    setup(client);
    await attempt("whatever");
    expect(screen.getByText("Réessayez dans 1 s")).toBeInTheDocument();
    expect(screen.getByTestId("lock-card")).not.toHaveAttribute("data-shake");
  });

  it("unexpected_error_shows_generic_message_without_shake", async () => {
    vi.useFakeTimers();
    const base = createDemoClient({ password: PASSWORD, delayMs: 0 });
    const client: ApiClient = { ...base, unlockVault: () => Promise.reject(new Error("boom")) };
    setup(client);
    await attempt("whatever");
    expect(screen.getByRole("alert")).toHaveTextContent("Une erreur inattendue est survenue");
    expect(screen.getByTestId("lock-card")).not.toHaveAttribute("data-shake");
    expect(submit()).toBeEnabled();
  });
});
