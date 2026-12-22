import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { RecoveryKeyPanel } from "./RecoveryKeyPanel";

async function setup() {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("Trombone-Velo-Grenier-47!");
  const key = await client.beginRecoveryKey(null);
  const onConfirmed = vi.fn();
  render(
    <ClientProvider client={client}>
      <RecoveryKeyPanel recoveryKey={key} onConfirmed={onConfirmed} />
    </ClientProvider>,
  );
  return { client, key, onConfirmed, user: userEvent.setup() };
}

const copy = () => screen.getByRole("button", { name: "Copier" });

afterEach(() => vi.useRealTimers());

describe("RecoveryKeyPanel copy and paste", () => {
  it("copy_goes_through_rust_and_says_so", async () => {
    const { client, user } = await setup();
    const spy = vi.spyOn(client, "copyRecoveryKey");
    await user.click(copy());
    expect(await screen.findByRole("button", { name: "Copié" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("60 s");
    // Rust reads its own key: the front never sends the secret back.
    expect(spy).toHaveBeenCalledWith();
  });

  it("copied_label_goes_back_after_a_moment", async () => {
    await setup();
    vi.useFakeTimers();
    fireEvent.click(copy());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("button", { name: "Copié" })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(copy()).toBeInTheDocument();
  });

  it("copy_failure_is_shown", async () => {
    const { client, user } = await setup();
    vi.spyOn(client, "copyRecoveryKey").mockRejectedValue({
      code: "clipboard_unavailable",
      message: "Impossible d'accéder au presse-papiers.",
    });
    await user.click(copy());
    expect(await screen.findByRole("alert")).toHaveTextContent("presse-papiers");
    expect(copy()).toBeInTheDocument();
  });

  it.each([
    ["end_only", (k: string) => k.slice(-9)],
    ["whole_key", (k: string) => k],
    ["spaces_and_line_break", (k: string) => `  ${k.replace(/-/g, " ")}\r\n`],
    ["line_break_in_the_middle", (k: string) => k.replace("-", "\n")],
  ])("pasted_check_is_accepted_%s", async (_name, make) => {
    const { key, onConfirmed, user } = await setup();
    await user.click(screen.getByRole("button", { name: "Je l’ai notée" }));
    await user.click(screen.getByLabelText(/8 derniers caractères/));
    await user.paste(make(key));
    await user.click(screen.getByRole("button", { name: "Terminer" }));
    await vi.waitFor(() => expect(onConfirmed).toHaveBeenCalledTimes(1));
  });
});
