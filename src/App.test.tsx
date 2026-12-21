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

it("renders the app name while the vault status loads", () => {
  renderApp(fakeApi());
  expect(screen.getByRole("main")).toHaveTextContent("Cipher");
});

it("temporary_window_style_shortcut_removed", async () => {
  const api = fakeApi(true);
  renderApp(api);
  await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
  await userEvent.keyboard("{Control>}{Alt>}{Shift>}w{/Shift}{/Alt}{/Control}");
  expect(api.set).not.toHaveBeenCalled();
});

async function openAppearance(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Réglages" }));
  const panel = await screen.findByRole("dialog", { name: "Réglages" });
  await user.click(within(panel).getByRole("button", { name: "Apparence" }));
  return panel;
}

const banner = {
  find: () => screen.findByText("Redémarrer pour appliquer"),
  query: () => screen.queryByText("Redémarrer pour appliquer"),
};

describe("window style restart", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("pending_restart_banner_survives_closing_the_panel", async () => {
    const user = userEvent.setup();
    const api = fakeApi(true);
    renderApp(api, await unlockedSeededClient());
    const panel = await openAppearance(user);
    const transparent = await within(panel).findByRole("radio", { name: "Transparent" });
    await waitFor(() => expect(transparent).toBeEnabled());
    await user.click(transparent);
    expect(await banner.find()).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Terminé" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Réglages" })).toBeNull());
    expect(banner.query()).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Redémarrer" }));
    expect(api.restart).toHaveBeenCalledTimes(1);
  });

  it("toggling_back_to_the_current_style_removes_the_banner", async () => {
    const user = userEvent.setup();
    renderApp(fakeApi(true), await unlockedSeededClient());
    const panel = await openAppearance(user);
    const transparent = await within(panel).findByRole("radio", { name: "Transparent" });
    await waitFor(() => expect(transparent).toBeEnabled());
    await user.click(transparent);
    expect(await banner.find()).toBeInTheDocument();
    await user.click(within(panel).getByRole("radio", { name: "Opaque" }));
    await waitFor(() => expect(banner.query()).toBeNull());
  });

  it("later_hides_the_banner_until_the_choice_changes", async () => {
    const user = userEvent.setup();
    renderApp(fakeApi(true), await unlockedSeededClient());
    const panel = await openAppearance(user);
    const transparent = await within(panel).findByRole("radio", { name: "Transparent" });
    await waitFor(() => expect(transparent).toBeEnabled());
    await user.click(transparent);
    await user.click(await screen.findByRole("button", { name: "Plus tard" }));
    expect(banner.query()).toBeNull();
    expect(within(panel).getByText("Redémarrage nécessaire pour appliquer")).toBeInTheDocument();
  });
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

  it("lock_closes_settings_and_clears_password_fields", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    renderApp(fakeApi(), client);

    await user.click(await screen.findByRole("button", { name: "Réglages" }));
    const panel = await screen.findByRole("dialog", { name: "Réglages" });
    await user.click(within(panel).getByRole("button", { name: "Sécurité" }));
    await user.type(within(panel).getByLabelText("Mot de passe actuel"), MASTER);
    await user.type(within(panel).getByLabelText("Nouveau mot de passe"), "Cheval-Lampe-Orage-91?");

    // Simulates the Rust auto-lock event while the form is half filled.
    await act(() => client.lockVault());
    await screen.findByRole("heading", { name: "Cipher est verrouillé" });
    expect(screen.queryByRole("dialog", { name: "Réglages", hidden: true })).toBeNull();
    expect(screen.queryByLabelText("Nouveau mot de passe")).toBeNull();

    // Unlocking again: the panel is closed and the fields are empty when reopened.
    await user.type(screen.getByLabelText("Mot de passe maître"), MASTER);
    await user.click(screen.getByRole("button", { name: "Déverrouiller" }));
    await user.click(await screen.findByRole("button", { name: "Réglages" }));
    const again = await screen.findByRole("dialog", { name: "Réglages" });
    await user.click(within(again).getByRole("button", { name: "Sécurité" }));
    expect(within(again).getByLabelText<HTMLInputElement>("Mot de passe actuel").value).toBe("");
    expect(within(again).getByLabelText<HTMLInputElement>("Nouveau mot de passe").value).toBe("");
  });

  it("lock_during_password_change_shows_the_outcome_on_the_lock_screen", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    const NEW = "Cheval-Lampe-Orage-91?";
    // Worst ordering: the vault-locked event reaches the front before the change resolves
    // (the panel is already unmounted when the success arrives).
    const change = client.changeMasterPassword.bind(client);
    client.changeMasterPassword = async (current, next) => {
      await change(current, next);
      await client.lockVault();
    };
    renderApp(fakeApi(), client);

    await user.click(await screen.findByRole("button", { name: "Réglages" }));
    const panel = await screen.findByRole("dialog", { name: "Réglages" });
    await user.click(within(panel).getByRole("button", { name: "Sécurité" }));
    await user.type(within(panel).getByLabelText("Mot de passe actuel"), MASTER);
    await user.type(within(panel).getByLabelText("Nouveau mot de passe"), NEW);
    await user.type(within(panel).getByLabelText("Confirmer le nouveau mot de passe"), NEW);
    await user.click(within(panel).getByRole("button", { name: "Changer le mot de passe" }));

    await screen.findByRole("heading", { name: "Cipher est verrouillé" });
    expect(
      await screen.findByText("Mot de passe maître modifié. Déverrouillez avec le nouveau."),
    ).toBeInTheDocument();

    // One-shot: gone after the next unlock, and not shown at the following lock.
    await user.type(screen.getByLabelText("Mot de passe maître"), NEW);
    await user.click(screen.getByRole("button", { name: "Déverrouiller" }));
    await screen.findByRole("option", { name: /Banque \(exemple\)/ });
    await act(() => client.lockVault());
    await screen.findByRole("heading", { name: "Cipher est verrouillé" });
    expect(screen.queryByText(/Déverrouillez avec le nouveau/)).toBeNull();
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
