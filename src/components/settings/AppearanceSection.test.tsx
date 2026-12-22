import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { PreferencesProvider } from "../../lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "../../lib/theme";
import { WindowStyleApiProvider } from "../../lib/WindowStyleApiContext";
import { WindowStyleStateProvider } from "../../lib/WindowStyleStateContext";
import type { WindowStyleApi } from "../../lib/windowStyle";
import { AppearanceSection } from "./AppearanceSection";

// jsdom reports a Linux user agent, where the transparent style is unavailable.
beforeEach(() => {
  vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
});

afterEach(() => {
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.background;
  vi.unstubAllGlobals();
});

function fakeApi(restartNeeded = true) {
  return {
    get: vi.fn().mockResolvedValue("opaque"),
    set: vi.fn().mockResolvedValue(restartNeeded),
    restart: vi.fn().mockResolvedValue(undefined),
  } satisfies WindowStyleApi;
}

function setup<A extends WindowStyleApi>(api: A = fakeApi() as unknown as A) {
  const client = createDemoClient({ delayMs: 0 });
  const spy = vi.spyOn(client, "updatePreferences");
  render(
    <ClientProvider client={client}>
      <PreferencesProvider initial={DEFAULT_PREFERENCES}>
        <WindowStyleApiProvider api={api}>
          <WindowStyleStateProvider>
            <AppearanceSection />
          </WindowStyleStateProvider>
        </WindowStyleApiProvider>
      </PreferencesProvider>
    </ClientProvider>,
  );
  return { client, spy, api };
}

describe("AppearanceSection", () => {
  it("appearance_theme_applies_and_saves", async () => {
    const user = userEvent.setup();
    const { spy } = setup();
    expect(screen.getByRole("radio", { name: "Système" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Sombre" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ theme: "dark" }));
    expect(screen.getByRole("radio", { name: "Sombre" })).toBeChecked();
  });

  it("window_buttons_apply_at_once_without_restart", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const { spy } = setup(api);
    const group = screen.getByRole("radiogroup", { name: "Boutons de la fenêtre" });
    expect(within(group).getByRole("radio", { name: "Windows" })).toBeChecked();
    await user.click(within(group).getByRole("radio", { name: "Apple" }));
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ windowButtons: "apple" }));
    expect(within(group).getByRole("radio", { name: "Apple" })).toBeChecked();
    expect(api.set).not.toHaveBeenCalled();
    expect(screen.queryByText("Redémarrage nécessaire pour appliquer")).not.toBeInTheDocument();
  });

  it("window_buttons_go_back_when_saving_fails", async () => {
    const user = userEvent.setup();
    const { spy } = setup();
    spy.mockRejectedValueOnce({ code: "save_failed", message: "Non enregistré" });
    await user.click(screen.getByRole("radio", { name: "Apple" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Non enregistré");
    expect(screen.getByRole("radio", { name: "Windows" })).toBeChecked();
  });

  it("macos_keeps_its_own_buttons", () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
    setup();
    expect(screen.queryByRole("radiogroup", { name: "Boutons de la fenêtre" })).toBeNull();
  });

  it("accent_and_background_apply_and_save", async () => {
    const user = userEvent.setup();
    const { spy } = setup();
    await user.click(screen.getByRole("radio", { name: "Vert" }));
    expect(document.documentElement.dataset.accent).toBe("green");
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ accent: "green" }));
    await user.click(screen.getByRole("radio", { name: "Forêt" }));
    expect(document.documentElement.dataset.background).toBe("forest");
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith({ background: "forest" }));
  });

  it("save_failure_reverts_and_shows_error", async () => {
    const user = userEvent.setup();
    const { client } = setup();
    vi.spyOn(client, "updatePreferences").mockRejectedValue({
      code: "io",
      message: "Écriture impossible.",
    });
    await user.click(screen.getByRole("radio", { name: "Clair" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Écriture impossible.");
    expect(document.documentElement.dataset.theme).toBe("system");
  });

  it("window_style_change_saves_and_shows_persistent_hint", async () => {
    const user = userEvent.setup();
    const { api } = setup(fakeApi(true));
    expect(screen.queryByText("Redémarrage nécessaire pour appliquer")).toBeNull();
    await user.click(await transparentReady());
    expect(api.set).toHaveBeenCalledWith("transparent");
    expect(screen.getByRole("radio", { name: "Transparent" })).toBeChecked();
    expect(screen.getByText("Redémarrage nécessaire pour appliquer")).toBeInTheDocument();
    // Back to the style the window already has: nothing to restart.
    await user.click(screen.getByRole("radio", { name: "Opaque" }));
    expect(screen.queryByText("Redémarrage nécessaire pour appliquer")).toBeNull();
  });

  it("window_style_stale_failure_does_not_overwrite_newer_choice", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    let rejectFirst: (e: unknown) => void = () => {};
    api.set
      .mockImplementationOnce(() => new Promise((_, reject) => (rejectFirst = reject)))
      .mockResolvedValue(true);
    setup(api);
    await user.click(await transparentReady()); // A: transparent, pending
    await user.click(screen.getByRole("radio", { name: "Opaque" })); // B
    await user.click(screen.getByRole("radio", { name: "Transparent" })); // C
    await waitFor(() => expect(api.set).toHaveBeenCalledTimes(3));
    await act(() => Promise.resolve(rejectFirst({ code: "io", message: "Échec." })));
    expect(screen.getByRole("radio", { name: "Transparent" })).toBeChecked();
  });

  it("window_style_failure_reverts_and_shows_error", async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    api.set.mockRejectedValue({ code: "io", message: "Échec." });
    setup(api);
    await user.click(await transparentReady());
    expect(await screen.findByRole("alert")).toHaveTextContent("Échec.");
    expect(screen.getByRole("radio", { name: "Opaque" })).toBeChecked();
  });

  it("checked_accent_has_a_non_colour_indicator", () => {
    setup();
    const mark = (name: string) =>
      screen.getByRole("radio", { name }).closest("label")?.querySelector("svg");
    expect(mark("Bleu")).not.toBeNull();
    expect(mark("Vert")).toBeNull();
  });

  it("transparent_is_disabled_on_linux_with_explanation", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
    setup();
    expect(await screen.findByRole("radio", { name: "Transparent" })).toBeDisabled();
    expect(screen.getByText(/pas disponible sous Linux/)).toBeInTheDocument();
    expect(
      screen.getByRole("radiogroup", { name: "Style de la fenêtre" }),
    ).toHaveAccessibleDescription(/pas disponible sous Linux/);
  });
});

/** The style is read asynchronously: the options stay disabled until it is known. */
async function transparentReady() {
  const radio = await screen.findByRole("radio", { name: "Transparent" });
  await waitFor(() => expect(radio).toBeEnabled());
  return radio;
}
