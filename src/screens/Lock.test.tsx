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

  it("enter_submits", async () => {
    const { onUnlocked, user } = setup(createDemoClient({ password: PASSWORD }));
    await user.type(field(), `${PASSWORD}{Enter}`);
    await vi.waitFor(() => expect(onUnlocked).toHaveBeenCalledTimes(1));
  });

  it("unlock_submits_once_while_pending", async () => {
    const client = createDemoClient({ password: PASSWORD, delayMs: 50 });
    const spy = vi.spyOn(client, "unlockVault");
    const { onUnlocked, user } = setup(client);
    await user.type(field(), PASSWORD);
    await user.keyboard("{Enter}{Enter}");
    expect(submit()).toBeDisabled();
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
  });
});
