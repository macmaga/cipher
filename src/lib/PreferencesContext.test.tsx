import { act, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import type { PreferencesPatch } from "./api";
import { ClientProvider } from "./ClientContext";
import { createDemoClient } from "./demoClient";
import { PreferencesProvider, usePreferences } from "./PreferencesContext";
import { DEFAULT_PREFERENCES } from "./theme";

afterEach(() => {
  const root = document.documentElement;
  delete root.dataset.theme;
  delete root.dataset.accent;
  delete root.dataset.background;
});

// Filled by <Probe/> so tests can call update() like a settings control would.
const handle: { update: (patch: PreferencesPatch) => Promise<unknown> } = {
  update: () => Promise.resolve(),
};
const update = (patch: PreferencesPatch) => handle.update(patch);

function Probe() {
  const prefs = usePreferences();
  useEffect(() => {
    handle.update = prefs.update;
  }, [prefs.update]);
  return (
    <p data-testid="prefs">
      {prefs.preferences.theme}/{prefs.preferences.accent}/{prefs.preferences.background}
    </p>
  );
}

function setup(client = createDemoClient({ delayMs: 0 })) {
  render(
    <ClientProvider client={client}>
      <PreferencesProvider initial={DEFAULT_PREFERENCES}>
        <Probe />
      </PreferencesProvider>
    </ClientProvider>,
  );
  return client;
}

describe("PreferencesProvider", () => {
  it("update_saves_then_applies", async () => {
    const client = setup();
    await act(async () => {
      await update({ theme: "dark", accent: "teal" });
    });
    expect(screen.getByTestId("prefs")).toHaveTextContent("dark/teal/default");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.accent).toBe("teal");
    expect(await client.getPreferences()).toMatchObject({ theme: "dark", accent: "teal" });
  });

  it("update_reverts_on_failure", async () => {
    const client = createDemoClient({ delayMs: 0 });
    let fail: (e: unknown) => void = () => {};
    client.updatePreferences = () =>
      new Promise((_, reject) => {
        fail = reject;
      });
    setup(client);

    let result: Promise<unknown> = Promise.resolve();
    act(() => {
      result = update({ background: "forest", accent: "red" });
    });
    // Applied right away (optimistic)...
    expect(screen.getByTestId("prefs")).toHaveTextContent("system/red/forest");
    expect(document.documentElement.dataset.background).toBe("forest");

    // ...and rolled back when saving fails; the error reaches the caller.
    const error = new Error("disk full");
    await act(async () => {
      fail(error);
      await expect(result).rejects.toBe(error);
    });
    expect(screen.getByTestId("prefs")).toHaveTextContent("system/blue/default");
    expect(document.documentElement.dataset.background).toBe("default");
    expect(document.documentElement.dataset.accent).toBe("blue");
  });
});
