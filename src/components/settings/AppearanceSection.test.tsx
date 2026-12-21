import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { PreferencesProvider } from "../../lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "../../lib/theme";
import { WindowStyleApiProvider } from "../../lib/WindowStyleApiContext";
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
          <AppearanceSection />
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

  it("window_style_change_shows_restart_banner", async () => {
    const user = userEvent.setup();
    const { api } = setup(fakeApi(true));
    const transparent = await screen.findByRole("radio", { name: "Transparent" });
    await waitFor(() => expect(screen.getByRole("radio", { name: "Opaque" })).toBeChecked());
    await user.click(transparent);
    expect(api.set).toHaveBeenCalledWith("transparent");
    expect(await screen.findByRole("status")).toHaveTextContent("Redémarrer pour appliquer");
    await user.click(screen.getByRole("button", { name: "Redémarrer" }));
    expect(api.restart).toHaveBeenCalledTimes(1);
  });

  it("window_style_banner_can_be_dismissed_and_skipped", async () => {
    const user = userEvent.setup();
    setup(fakeApi(true));
    await user.click(await transparentReady());
    await user.click(await screen.findByRole("button", { name: "Plus tard" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("window_style_no_restart_needed_shows_no_banner", async () => {
    const user = userEvent.setup();
    const { api } = setup(fakeApi(false));
    await user.click(await transparentReady());
    await waitFor(() => expect(api.set).toHaveBeenCalled());
    expect(screen.queryByRole("status")).toBeNull();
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

  it("transparent_is_disabled_on_linux_with_explanation", async () => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });
    setup();
    expect(await screen.findByRole("radio", { name: "Transparent" })).toBeDisabled();
    expect(screen.getByText(/pas disponible sous Linux/)).toBeInTheDocument();
  });
});

/** The style is read asynchronously: the options stay disabled until it is known. */
async function transparentReady() {
  const radio = await screen.findByRole("radio", { name: "Transparent" });
  await waitFor(() => expect(radio).toBeEnabled());
  return radio;
}
