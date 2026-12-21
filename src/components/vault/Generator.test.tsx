import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import type { ApiClient } from "../../lib/client";
import { ToastProvider } from "../ui/Toast";
import { GeneratorPanel, strengthLabel } from "./GeneratorPanel";
import { GeneratorSheet } from "./GeneratorSheet";

async function makeClient(): Promise<ApiClient> {
  const client = createDemoClient({ password: "password-1", delayMs: 0 });
  await client.unlockVault("password-1");
  return client;
}

function renderPanel(client: ApiClient, onUse?: (password: string) => void) {
  return render(
    <ClientProvider client={client}>
      <ToastProvider>
        <GeneratorPanel onUse={onUse} />
      </ToastProvider>
    </ClientProvider>,
  );
}

const generated = () => screen.getByTestId("generated-password");

async function waitForPassword(): Promise<string> {
  await waitFor(() => expect(generated().textContent ?? "").not.toBe(""));
  return generated().textContent ?? "";
}

describe("GeneratorPanel", () => {
  it("generator_generates_on_open_with_defaults", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "generatePassword");
    renderPanel(client);
    const password = await waitForPassword();
    expect(password).toHaveLength(20);
    expect(spy).toHaveBeenCalledWith({
      mode: "random",
      length: 20,
      lowercase: true,
      uppercase: true,
      digits: true,
      symbols: true,
      excludeAmbiguous: false,
    });
    expect(screen.getByRole("radio", { name: "Aléatoire" })).toBeChecked();
    expect(screen.getByText(/≈ \d+ bits/)).toBeInTheDocument();
  });

  it("changing_length_regenerates", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "generatePassword");
    renderPanel(client);
    await waitForPassword();
    fireEvent.change(screen.getByRole("slider", { name: "Longueur" }), {
      target: { value: "32" },
    });
    await waitFor(() => expect(generated().textContent).toHaveLength(32));
    expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ length: 32 }));
    // The numeric field follows the slider, and typing a valid length regenerates too.
    const field = screen.getByRole("spinbutton", { name: "Longueur en caractères" });
    expect(field).toHaveValue(32);
    // Typing does not draw on every keystroke: the value is committed on blur...
    let calls = spy.mock.calls.length;
    fireEvent.change(field, { target: { value: "1" } });
    fireEvent.change(field, { target: { value: "12" } });
    expect(spy.mock.calls.length).toBe(calls);
    fireEvent.blur(field);
    await waitFor(() => expect(generated().textContent).toHaveLength(12));
    expect(spy.mock.calls.length).toBe(calls + 1);
    // ...or on Enter.
    await userEvent.clear(field);
    await userEvent.type(field, "40{Enter}");
    await waitFor(() => expect(generated().textContent).toHaveLength(40));
    // Out of range: no request, the field reverts.
    calls = spy.mock.calls.length;
    fireEvent.change(field, { target: { value: "3" } });
    fireEvent.blur(field);
    expect(spy.mock.calls.length).toBe(calls);
    expect(field).toHaveValue(40);
  });

  it("ignores_late_responses", async () => {
    const client = await makeClient();
    const resolvers: Array<(v: { password: string; entropyBits: number }) => void> = [];
    vi.spyOn(client, "generatePassword").mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve)),
    );
    renderPanel(client);
    await waitFor(() => expect(resolvers.length).toBe(1));
    fireEvent.change(screen.getByRole("slider", { name: "Longueur" }), {
      target: { value: "30" },
    });
    expect(resolvers.length).toBe(2);
    act(() => resolvers[1]({ password: "newest-password", entropyBits: 90 }));
    await waitFor(() => expect(generated()).toHaveTextContent("newest-password"));
    act(() => resolvers[0]({ password: "stale-password", entropyBits: 90 }));
    await Promise.resolve();
    expect(generated()).toHaveTextContent("newest-password");
  });

  it("passphrase_mode_shows_words_options", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "generatePassword");
    renderPanel(client);
    await waitForPassword();
    expect(screen.queryByRole("slider", { name: "Nombre de mots" })).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Phrase de passe" }));
    expect(screen.getByRole("slider", { name: "Nombre de mots" })).toHaveValue("5");
    expect(screen.getByLabelText("Séparateur")).toHaveValue("hyphen");
    expect(screen.getByLabelText("Majuscule à chaque mot")).not.toBeChecked();
    expect(screen.getByLabelText("Ajouter un chiffre")).not.toBeChecked();
    expect(screen.queryByRole("slider", { name: "Longueur" })).toBeNull();
    await waitFor(() =>
      expect(spy).toHaveBeenLastCalledWith({
        mode: "passphrase",
        words: 5,
        separator: "hyphen",
        capitalize: false,
        includeNumber: false,
        wordlist: "eff_en",
      }),
    );
    await waitFor(() => expect(generated().textContent?.split("-").length).toBeGreaterThan(4));
    await userEvent.selectOptions(screen.getByLabelText("Séparateur"), "space");
    await waitFor(() =>
      expect(spy).toHaveBeenLastCalledWith(expect.objectContaining({ separator: "space" })),
    );
  });

  it("strength_label_from_entropy", async () => {
    expect(strengthLabel(59)).toBe("Faible");
    expect(strengthLabel(59.9)).toBe("Faible");
    expect(strengthLabel(60)).toBe("Correct");
    expect(strengthLabel(79.9)).toBe("Correct");
    expect(strengthLabel(80)).toBe("Fort");
    expect(strengthLabel(99.9)).toBe("Fort");
    expect(strengthLabel(100)).toBe("Excellent");
    const client = await makeClient();
    vi.spyOn(client, "generatePassword").mockResolvedValue({
      password: "abc",
      entropyBits: 59.4,
    });
    renderPanel(client);
    expect(await screen.findByText("≈ 59 bits")).toBeInTheDocument();
    expect(screen.getByText("Faible")).toBeInTheDocument();
  });

  it("announces_entropy_not_password", async () => {
    const client = await makeClient();
    renderPanel(client);
    const password = await waitForPassword();
    const live = screen.getByTestId("generator-live");
    expect(live).toHaveAttribute("aria-live", "polite");
    expect(live).toHaveTextContent(/≈ \d+ bits · (Faible|Correct|Fort|Excellent)/);
    expect(live.textContent).not.toContain(password);
    expect(live.contains(generated())).toBe(false);
  });

  it("regenerate_requests_new_password", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "generatePassword");
    renderPanel(client);
    const first = await waitForPassword();
    const calls = spy.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Régénérer" }));
    await waitFor(() => expect(spy.mock.calls.length).toBe(calls + 1));
    await waitFor(() => expect(generated().textContent).not.toBe(first));
  });

  it("copy_generated_uses_client", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "copyGenerated");
    renderPanel(client);
    const password = await waitForPassword();
    await userEvent.click(screen.getByRole("button", { name: "Copier" }));
    expect(spy).toHaveBeenCalledWith(password);
    expect(
      await screen.findByText("Copié · effacé du presse-papiers dans 30 s"),
    ).toBeInTheDocument();
  });

  it("native_copy_of_password_goes_through_protected_copy", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "copyGenerated");
    renderPanel(client);
    const password = await waitForPassword();
    const event = createEvent.copy(generated());
    fireEvent(generated(), event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(spy).toHaveBeenCalledWith(password));
    expect(
      await screen.findByText("Copié · effacé du presse-papiers dans 30 s"),
    ).toBeInTheDocument();
  });

  it("copy_failure_is_shown_as_alert_in_panel", async () => {
    const client = await makeClient();
    vi.spyOn(client, "copyGenerated").mockRejectedValue({
      code: "clipboard_unavailable",
      message: "Impossible d’accéder au presse-papiers.",
    });
    renderPanel(client);
    await waitForPassword();
    await userEvent.click(screen.getByRole("button", { name: "Copier" }));
    expect((await screen.findByRole("alert")).textContent).toContain("presse-papiers");
  });

  it("no_set_selected_disables_and_explains", async () => {
    const client = await makeClient();
    const spy = vi.spyOn(client, "generatePassword");
    renderPanel(client);
    await waitForPassword();
    for (const name of [/Minuscules/, /Majuscules/, /Chiffres/]) {
      await userEvent.click(screen.getByRole("checkbox", { name }));
    }
    await waitFor(() => expect(generated().textContent).toMatch(/^[^a-zA-Z0-9]+$/));
    const calls = spy.mock.calls.length;
    await userEvent.click(screen.getByRole("checkbox", { name: /Symboles/ }));
    expect(spy.mock.calls.length).toBe(calls);
    expect(
      screen.getByText("Cochez au moins un jeu de caractères pour générer un mot de passe."),
    ).toBeInTheDocument();
    expect(generated().textContent).toBe("");
    expect(screen.getByRole("button", { name: "Copier" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Régénérer" })).toBeDisabled();
    expect(screen.queryByText(/≈ \d+ bits/)).toBeNull();
    // Re-checking one set generates again.
    await userEvent.click(screen.getByRole("checkbox", { name: /Chiffres/ }));
    await waitFor(() => expect(generated().textContent).toMatch(/^[0-9]{20}$/));
  });

  it("shows_use_only_with_on_use", async () => {
    const client = await makeClient();
    const onUse = vi.fn();
    renderPanel(client, onUse);
    const password = await waitForPassword();
    await userEvent.click(screen.getByRole("button", { name: "Utiliser" }));
    expect(onUse).toHaveBeenCalledWith(password);
  });
});

describe("GeneratorSheet", () => {
  function renderSheet(client: ApiClient, open: boolean) {
    const onClose = vi.fn();
    const ui = (isOpen: boolean) => (
      <ClientProvider client={client}>
        <ToastProvider>
          <GeneratorSheet open={isOpen} onClose={onClose} />
        </ToastProvider>
      </ClientProvider>
    );
    const view = render(ui(open));
    return { onClose, rerender: (isOpen: boolean) => view.rerender(ui(isOpen)) };
  }

  it("has_accessible_generate_and_test_tabs", async () => {
    const client = await makeClient();
    renderSheet(client, true);
    const dialog = await screen.findByRole("dialog", { name: "Générateur" });
    const tablist = within(dialog).getByRole("tablist");
    const generate = within(tablist).getByRole("tab", { name: "Générer" });
    const test = within(tablist).getByRole("tab", { name: "Tester" });
    expect(generate).toHaveAttribute("aria-selected", "true");
    expect(test).toHaveAttribute("aria-selected", "false");
    // aria-controls only points at a panel that exists.
    expect(test).not.toHaveAttribute("aria-controls");
    const controlled = generate.getAttribute("aria-controls") ?? "";
    expect(document.getElementById(controlled)).toHaveAttribute("role", "tabpanel");
    expect(within(dialog).getByRole("tabpanel", { name: "Générer" })).toBeInTheDocument();
    await userEvent.click(test);
    expect(test).toHaveAttribute("aria-selected", "true");
    expect(within(dialog).getByRole("tabpanel", { name: "Tester" })).toBeInTheDocument();
    expect(screen.queryByTestId("generated-password")).toBeNull();
    // Arrow keys move between tabs.
    test.focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(generate).toHaveAttribute("aria-selected", "true");
    expect(generate).toHaveFocus();
  });

  it("generator_state_cleared_on_close", async () => {
    const client = await makeClient();
    const { rerender } = renderSheet(client, true);
    await waitForPassword();
    await userEvent.click(screen.getByRole("radio", { name: "Phrase de passe" }));
    const passphrase = await waitForPassword();
    await userEvent.click(screen.getByRole("tab", { name: "Tester" }));
    rerender(false);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(passphrase)).toBeNull();
    rerender(true);
    await screen.findByRole("dialog", { name: "Générateur" });
    // Back to the defaults: first tab, random mode, a fresh 20-character password.
    expect(screen.getByRole("tab", { name: "Générer" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("radio", { name: "Aléatoire" })).toBeChecked();
    const fresh = await waitForPassword();
    expect(fresh).toHaveLength(20);
    expect(fresh).not.toBe(passphrase);
  });

  it("close_button_calls_on_close", async () => {
    const client = await makeClient();
    const { onClose } = renderSheet(client, true);
    await screen.findByRole("dialog", { name: "Générateur" });
    await userEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(onClose).toHaveBeenCalled();
  });
});
