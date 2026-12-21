import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ClientProvider } from "./lib/ClientContext";
import type { ApiClient } from "./lib/client";
import { createDemoClient, seedDemoEntries } from "./lib/demoClient";
import { PreferencesProvider } from "./lib/PreferencesContext";
import { DEFAULT_PREFERENCES } from "./lib/theme";
import { WindowStyleApiProvider } from "./lib/WindowStyleApiContext";
import type { WindowStyleApi } from "./lib/windowStyle";

function fakeApi(setResult: boolean | Error = true) {
  const api = {
    get: vi.fn().mockResolvedValue("opaque"),
    set:
      setResult instanceof Error
        ? vi.fn().mockRejectedValue(setResult)
        : vi.fn().mockResolvedValue(setResult),
    restart: vi.fn().mockResolvedValue(undefined),
  };
  return api satisfies WindowStyleApi;
}

function renderApp(api: WindowStyleApi, client: ApiClient = createDemoClient({ delayMs: 0 })) {
  render(
    <ClientProvider client={client}>
      <PreferencesProvider initial={DEFAULT_PREFERENCES}>
        <WindowStyleApiProvider api={api}>
          <App />
        </WindowStyleApiProvider>
      </PreferencesProvider>
    </ClientProvider>,
  );
}

const SHORTCUT = "{Control>}{Alt>}{Shift>}w{/Shift}{/Alt}{/Control}";

it("renders the app name while the vault status loads", () => {
  renderApp(fakeApi());
  expect(screen.getByRole("main")).toHaveTextContent("Cipher");
});

it("App shows the restart banner after the shortcut when a restart is required", async () => {
  const api = fakeApi(true);
  renderApp(api);
  await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
  await userEvent.keyboard(SHORTCUT);
  expect(await screen.findByRole("status")).toHaveTextContent("Redémarrer pour appliquer");
  expect(api.set).toHaveBeenCalledWith("transparent");
  await userEvent.click(screen.getByRole("button", { name: "Redémarrer" }));
  expect(api.restart).toHaveBeenCalledTimes(1);
});

it("App hides the banner on « Plus tard »", async () => {
  renderApp(fakeApi(true));
  await userEvent.keyboard(SHORTCUT);
  await userEvent.click(await screen.findByRole("button", { name: "Plus tard" }));
  expect(screen.queryByRole("status")).toBeNull();
});

it("App does not show the banner when no restart is required", async () => {
  const api = fakeApi(false);
  renderApp(api);
  await userEvent.keyboard(SHORTCUT);
  await vi.waitFor(() => expect(api.set).toHaveBeenCalled());
  expect(screen.queryByRole("status")).toBeNull();
});

it("App shows nothing and logs when set fails", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const api = fakeApi(new Error("échec"));
  renderApp(api);
  await userEvent.keyboard(SHORTCUT);
  await vi.waitFor(() => expect(spy).toHaveBeenCalled());
  expect(screen.queryByRole("status")).toBeNull();
  spy.mockRestore();
});

it("hides the restart banner when the style is toggled back", async () => {
  const api = fakeApi(true);
  api.set.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  renderApp(api);
  await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
  await userEvent.keyboard(SHORTCUT);
  expect(await screen.findByRole("status")).toBeInTheDocument();
  await userEvent.keyboard(SHORTCUT);
  await vi.waitFor(() => expect(api.set).toHaveBeenCalledTimes(2));
  expect(api.set).toHaveBeenLastCalledWith("opaque");
  await vi.waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("ignores the shortcut until the current style is known", async () => {
  const api = fakeApi(true);
  api.get.mockReturnValue(new Promise(() => {}));
  renderApp(api);
  await userEvent.keyboard(SHORTCUT);
  expect(api.set).not.toHaveBeenCalled();
});

it("App reflects the window style on the html element", async () => {
  const api = fakeApi();
  api.get.mockResolvedValue("opaque");
  renderApp(api);
  await vi.waitFor(() => expect(document.documentElement.dataset.windowStyle).toBe("opaque"));
});

it("App reflects a transparent window style on the html element", async () => {
  const api = fakeApi();
  api.get.mockResolvedValue("transparent");
  renderApp(api);
  await vi.waitFor(() => expect(document.documentElement.dataset.windowStyle).toBe("transparent"));
});

// Strong enough for the onboarding strength gate (score >= 3).
const MASTER = "Trombone-Velo-Grenier-47!";

async function unlockedSeededClient(): Promise<ApiClient> {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault(MASTER);
  await seedDemoEntries(client);
  return client;
}

const nav = (hidden = false) => screen.queryByRole("navigation", { hidden });

describe("screens", () => {
  it("full_flow_create_lock_unlock_add_entry", async () => {
    const user = userEvent.setup();
    renderApp(fakeApi());

    await screen.findByRole("heading", { name: "Bienvenue dans Cipher" });
    await user.type(screen.getByLabelText("Mot de passe maître"), MASTER);
    await user.type(screen.getByLabelText("Confirmer le mot de passe"), MASTER);
    await user.click(screen.getByRole("checkbox", { name: "J'ai compris" }));
    await user.click(screen.getByRole("button", { name: "Créer le coffre" }));

    expect(await screen.findByRole("navigation", { name: "Navigation du coffre" })).toBeVisible();
    expect(screen.getByText("Aucun élément")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Verrouiller" }));
    await screen.findByRole("heading", { name: "Cipher est verrouillé" });
    await waitFor(() => expect(nav(true)).toBeNull());

    await user.type(screen.getByLabelText("Mot de passe maître"), MASTER);
    await user.click(screen.getByRole("button", { name: "Déverrouiller" }));
    await screen.findByRole("navigation", { name: "Navigation du coffre" });

    await user.click(screen.getByRole("button", { name: "Nouvel élément" }));
    const dialog = await screen.findByRole("dialog", { name: "Nouvel élément" });
    await user.type(within(dialog).getByLabelText("Titre"), "Banque test");
    await user.type(within(dialog).getByLabelText("Nom d’utilisateur"), "jean");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const option = await screen.findByRole("option", { name: /Banque test/ });
    await waitFor(() => expect(option).toHaveAttribute("aria-selected", "true"));
    expect(await screen.findByRole("heading", { name: "Banque test" })).toBeInTheDocument();
  });

  it("vault_locked_event_clears_open_sheet_and_revealed_password", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    renderApp(fakeApi(), client);

    await user.click(await screen.findByRole("option", { name: /Banque \(exemple\)/ }));
    await user.click(await screen.findByRole("button", { name: "Afficher le mot de passe" }));
    expect(await screen.findByText("demo-banque-1")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Modifier" }));
    await screen.findByRole("dialog", { name: "Modifier l’élément" });

    // Simulates the Rust auto-lock event.
    await act(() => client.lockVault());

    await screen.findByRole("heading", { name: "Cipher est verrouillé" });
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    expect(screen.queryByText("demo-banque-1")).toBeNull();
    await waitFor(() => expect(nav(true)).toBeNull());
    expect(document.body).not.toHaveTextContent("(exemple)");
  });

  it("lock_keeps_the_blurred_ui_inert_until_the_transition_ends", async () => {
    const user = userEvent.setup();
    renderApp(fakeApi(), await unlockedSeededClient());
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });

    await user.click(screen.getByRole("button", { name: "Verrouiller" }));
    await screen.findByRole("heading", { name: "Cipher est verrouillé" });
    // Still mounted for the blur, but hidden from assistive tech, inert and emptied.
    expect(nav()).toBeNull();
    const hidden = nav(true);
    expect(hidden).not.toBeNull();
    expect(hidden?.closest("[inert]")).not.toBeNull();
    expect(document.body).not.toHaveTextContent("(exemple)");
    await waitFor(() => expect(nav(true)).toBeNull());
  });

  it("restorable_status_shows_restore_screen", async () => {
    const user = userEvent.setup();
    const demo = createDemoClient({ password: MASTER, delayMs: 0 });
    const client: ApiClient = {
      ...demo,
      vaultStatus: vi.fn().mockResolvedValueOnce("restorable").mockImplementation(demo.vaultStatus),
    };
    renderApp(fakeApi(), client);

    await screen.findByRole("heading", { name: "Sauvegarde trouvée" });
    await user.click(screen.getByRole("button", { name: "Restaurer la sauvegarde" }));
    expect(await screen.findByRole("heading", { name: "Cipher est verrouillé" })).toBeVisible();
  });

  it("locked_status_shows_lock_screen_and_unlock_loads_entries", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    await client.lockVault();
    renderApp(fakeApi(), client);

    await user.type(await screen.findByLabelText("Mot de passe maître"), MASTER);
    await user.click(screen.getByRole("button", { name: "Déverrouiller" }));
    expect(await screen.findByRole("option", { name: /Banque \(exemple\)/ })).toBeInTheDocument();
  });

  it("reports_activity_through_the_client", async () => {
    const client = createDemoClient({ delayMs: 0 });
    const spy = vi.spyOn(client, "reportActivity");
    renderApp(fakeApi(), client);
    await screen.findByRole("heading", { name: "Bienvenue dans Cipher" });
    fireEvent.keyDown(window, { key: "a" });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

// Mirrors the serialized Tauri error shape (a plain object, not an Error).
const readFailed = { code: "read_failed", message: "Lecture du coffre impossible" };

describe("vault load failures", () => {
  it("entries_load_failure_shows_an_alert_with_retry", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    vi.spyOn(client, "listEntries").mockRejectedValueOnce(readFailed);
    renderApp(fakeApi(), client);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Impossible de charger les éléments");
    expect(alert).toHaveTextContent("Lecture du coffre impossible");
    await user.click(within(alert).getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("option", { name: /Banque \(exemple\)/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("status_failure_after_unlock_shows_an_alert_with_retry", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    await client.lockVault();
    const realStatus = client.vaultStatus;
    vi.spyOn(client, "vaultStatus")
      .mockImplementationOnce(realStatus)
      .mockRejectedValueOnce(readFailed)
      .mockImplementation(realStatus);
    renderApp(fakeApi(), client);

    await user.type(await screen.findByLabelText("Mot de passe maître"), MASTER);
    await user.click(screen.getByRole("button", { name: "Déverrouiller" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Impossible de lire l’état du coffre");
    expect(alert).toHaveTextContent("Lecture du coffre impossible");
    await user.click(within(alert).getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("option", { name: /Banque \(exemple\)/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
