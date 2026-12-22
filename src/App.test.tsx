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

/** Goes through the "note your key" step and returns the key. */
async function confirmShownKey(user: ReturnType<typeof userEvent.setup>): Promise<string> {
  const key = (await screen.findByTestId("recovery-key")).textContent;
  await user.click(screen.getByRole("button", { name: "Je l’ai notée" }));
  await user.type(screen.getByLabelText(/8 derniers caractères/), key.slice(-9));
  await user.click(screen.getByRole("button", { name: "Terminer" }));
  return key;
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
    await confirmShownKey(user);

    expect(await screen.findByRole("navigation", { name: "Navigation du coffre" })).toBeVisible();
    expect(await screen.findByText("Aucun élément")).toBeInTheDocument();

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

  it("a_failed_load_is_not_an_empty_list", async () => {
    const client = await unlockedSeededClient();
    vi.spyOn(client, "listEntries").mockRejectedValueOnce(readFailed);
    renderApp(fakeApi(), client);
    await screen.findByRole("alert");
    expect(screen.queryByText("Aucun élément")).toBeNull();
  });

  it("first_status_failure_can_be_retried", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    vi.spyOn(client, "vaultStatus").mockRejectedValueOnce(readFailed);
    renderApp(fakeApi(), client);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Lecture du coffre impossible");
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("option", { name: /Banque \(exemple\)/ })).toBeInTheDocument();
  });

  it("password_notice_is_forgotten_once_its_success_was_seen", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    const NEW = "Cheval-Lampe-Orage-91?";
    renderApp(fakeApi(), client);
    await user.click(await screen.findByRole("button", { name: "Réglages" }));
    const panel = await screen.findByRole("dialog", { name: "Réglages" });
    await user.click(within(panel).getByRole("button", { name: "Sécurité" }));
    await user.type(within(panel).getByLabelText("Mot de passe actuel"), MASTER);
    await user.type(within(panel).getByLabelText("Nouveau mot de passe"), NEW);
    await user.type(within(panel).getByLabelText("Confirmer le nouveau mot de passe"), NEW);
    await user.click(within(panel).getByRole("button", { name: "Changer le mot de passe" }));
    await within(panel).findByText(/Utilisez-le au prochain/);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await act(() => client.lockVault());
    await screen.findByRole("heading", { name: "Cipher est verrouillé" });
    expect(screen.queryByText(/Déverrouillez avec le nouveau/)).toBeNull();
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

describe("recovery key", () => {
  const NEW = "Cheval-Lampe-Orage-91?";

  it("forgotten_password_is_reset_with_the_key_and_keeps_the_entries", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    const key = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(key.slice(-9));
    await client.lockVault();
    renderApp(fakeApi(), client);

    await user.click(await screen.findByRole("button", { name: "Mot de passe oublié ?" }));
    await user.click(await screen.findByLabelText("Clé de récupération"));
    await user.paste(key.toLowerCase());
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEW);
    await user.type(screen.getByLabelText("Confirmer le nouveau mot de passe"), NEW);
    await user.click(screen.getByRole("button", { name: "Réinitialiser le mot de passe" }));

    const next = await confirmShownKey(user);
    expect(next).not.toBe(key);
    expect(await screen.findByRole("option", { name: /Banque \(exemple\)/ })).toBeInTheDocument();
    await client.lockVault();
    await client.unlockVault(NEW);
  });

  it("reset_accepts_a_pasted_key_with_noise", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    const key = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(key);
    await client.lockVault();
    renderApp(fakeApi(), client);
    await user.click(await screen.findByRole("button", { name: "Mot de passe oublié ?" }));
    await user.click(await screen.findByLabelText("Clé de récupération"));
    await user.paste(`  ${key.replace(/-/g, " \u2013 ")}\r\n`);
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEW);
    await user.type(screen.getByLabelText("Confirmer le nouveau mot de passe"), NEW);
    await user.click(screen.getByRole("button", { name: "Réinitialiser le mot de passe" }));
    expect(await screen.findByTestId("recovery-key")).toBeInTheDocument();
  });

  it("lock_during_the_new_key_step_returns_to_the_lock_screen", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    const key = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(key.slice(-9));
    await client.lockVault();
    renderApp(fakeApi(), client);
    await user.click(await screen.findByRole("button", { name: "Mot de passe oublié ?" }));
    await user.click(await screen.findByLabelText("Clé de récupération"));
    await user.paste(key);
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEW);
    await user.type(screen.getByLabelText("Confirmer le nouveau mot de passe"), NEW);
    await user.click(screen.getByRole("button", { name: "Réinitialiser le mot de passe" }));
    await screen.findByTestId("recovery-key");

    await act(() => client.lockVault());
    expect(await screen.findByRole("button", { name: "Déverrouiller" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Mot de passe maître modifié");
    expect(screen.queryByTestId("recovery-key")).toBeNull();
  });

  it("without_the_key_an_empty_vault_needs_a_double_confirmation", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    await client.lockVault();
    const archive = vi.spyOn(client, "archiveVault");
    renderApp(fakeApi(), client);
    await user.click(await screen.findByRole("button", { name: "Mot de passe oublié ?" }));
    expect(await screen.findByText(/n’a pas de clé de récupération/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Je n’ai pas ma clé" }));

    const erase = screen.getByRole("button", { name: "Créer un coffre vide" });
    expect(erase).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: /Je comprends/ }));
    expect(erase).toBeDisabled();
    await user.type(screen.getByLabelText("Tapez EFFACER pour confirmer"), "EFFACER");
    expect(archive).not.toHaveBeenCalled();
    await user.click(erase);
    await screen.findByRole("heading", { name: "Bienvenue dans Cipher" });
  });

  it("wrong_key_shows_the_error_and_keeps_the_typed_key", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    const key = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(key.slice(-9));
    await client.lockVault();
    renderApp(fakeApi(), client);
    await user.click(await screen.findByRole("button", { name: "Mot de passe oublié ?" }));
    const wrong = "0000-".repeat(7) + "0000";
    await user.click(await screen.findByLabelText("Clé de récupération"));
    await user.paste(wrong);
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEW);
    await user.type(screen.getByLabelText("Confirmer le nouveau mot de passe"), NEW);
    await user.click(screen.getByRole("button", { name: "Réinitialiser le mot de passe" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Clé de récupération incorrecte");
    // A single mistyped character should not mean typing 32 again.
    expect(screen.getByLabelText("Clé de récupération")).toHaveValue(wrong);
    expect(screen.getByLabelText("Nouveau mot de passe")).toHaveValue("");
  });

  it("existing_vault_without_key_is_told_and_can_create_one", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    await client.lockVault();
    await client.unlockVault(MASTER);
    renderApp(fakeApi(), client);

    await user.click(await screen.findByRole("button", { name: "Créer une clé" }));
    const panel = await screen.findByRole("dialog", { name: "Réglages" });
    await user.type(within(panel).getByLabelText("Mot de passe maître"), MASTER);
    await user.click(within(panel).getByRole("button", { name: "Créer une clé" }));
    await confirmShownKey(user);
    expect(await within(panel).findByText("Clé de récupération active.")).toBeInTheDocument();
    await user.click(within(panel).getByRole("button", { name: "Terminé" }));
    await waitFor(() => expect(screen.queryByText(/Ce coffre n’a pas de clé/)).toBeNull());
  });

  async function openReset(user: ReturnType<typeof userEvent.setup>, client: ApiClient) {
    const key = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(key.slice(-9));
    await client.lockVault();
    renderApp(fakeApi(), client);
    await user.click(await screen.findByRole("button", { name: "Mot de passe oublié ?" }));
    await user.click(await screen.findByLabelText("Clé de récupération"));
    await user.paste(key);
  }

  it("cannot_leave_the_form_while_the_reset_runs", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    let finish = () => {};
    const real = client.recoverVault.bind(client);
    client.recoverVault = async (key, next) => {
      await new Promise<void>((r) => (finish = r));
      await real(key, next);
    };
    await openReset(user, client);
    await user.type(screen.getByLabelText("Nouveau mot de passe"), NEW);
    await user.type(screen.getByLabelText("Confirmer le nouveau mot de passe"), NEW);
    await user.click(screen.getByRole("button", { name: "Réinitialiser le mot de passe" }));
    expect(screen.getByRole("button", { name: "Retour" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Je n’ai pas ma clé" })).toBeDisabled();
    act(() => finish());
    expect(await screen.findByTestId("recovery-key")).toBeInTheDocument();
  });

  it("lock_event_before_the_reset_announces_no_password_change", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    const listeners: (() => void)[] = [];
    const listen = client.onVaultLocked.bind(client);
    client.onVaultLocked = (cb) => {
      listeners.push(cb);
      return listen(cb);
    };
    await openReset(user, client);
    act(() => listeners.forEach((cb) => cb()));
    expect(screen.queryByText(/Mot de passe maître modifié/)).toBeNull();
  });

  it("dismissed_banner_returns_when_the_key_is_lost_again", async () => {
    const user = userEvent.setup();
    const client = await unlockedSeededClient();
    renderApp(fakeApi(), client);
    await user.click(await screen.findByRole("button", { name: "Rappeler plus tard" }));
    const reopen = async () => {
      await user.click(screen.getByRole("button", { name: "Réglages" }));
      const panel = await screen.findByRole("dialog", { name: "Réglages" });
      await user.click(within(panel).getByRole("button", { name: "Terminé" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Réglages" })).toBeNull());
    };
    const key = await client.beginRecoveryKey(null);
    await client.confirmRecoveryKey(key.slice(-9));
    await reopen();
    await client.changeMasterPassword(MASTER, NEW);
    await reopen();
    expect(await screen.findByText(/Ce coffre n’a pas de clé/)).toBeInTheDocument();
  });
});
