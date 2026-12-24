import { screen, waitFor } from "@testing-library/dom";
import { beforeEach, expect, it, vi } from "vitest";
import axe from "axe-core";
import { startPopup, type PopupDeps } from "../src/popup/popup";

let sent: { type: string }[];

function open(answers: Record<string, unknown>, extra: Partial<PopupDeps> = {}) {
  sent = [];
  const deps: PopupDeps = {
    send: (message) => {
      sent.push(message);
      return Promise.resolve(answers[message.type] as never);
    },
    activeTab: () => Promise.resolve({ id: 7, url: "https://github.com/login?x=1" }),
    fillTab: () => Promise.resolve({ type: "filled" }),
    openLinkPage: vi.fn(),
    hasAccess: () => Promise.resolve(true),
    askAccess: () => Promise.resolve(true),
    close: vi.fn(),
    linking: false,
    ...extra,
  };
  void startPopup(document.body, deps);
  return deps;
}

const state = (name: string) => ({ type: "state", state: name });
const list = {
  type: "accounts",
  accounts: [
    { id: "1", title: "GitHub", username: "jean", url: "https://github.com", exact: true },
    { id: "2", title: "<b>Autre</b>", username: "", url: "https://gist.github.com", exact: false },
  ],
};

beforeEach(() => {
  document.body.innerHTML = "";
});

it("popup_lists_accounts_of_the_active_tab", async () => {
  const fillTab = vi.fn(() => Promise.resolve({ type: "filled" as const }));
  const deps = open({ status: state("ready"), tab_accounts: list }, { fillTab });
  const first = await screen.findByRole("button", { name: /GitHub/ });
  expect(sent[1]).toEqual({ type: "tab_accounts", page: "https://github.com" });
  expect(screen.getByText("enregistré pour gist.github.com")).toBeTruthy();
  // Shown as text, never as HTML.
  expect(screen.getByText("<b>Autre</b>")).toBeTruthy();
  const { violations } = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  expect(violations.map((v) => v.id)).toEqual([]);
  first.click();
  await waitFor(() => expect(deps.close).toHaveBeenCalled());
  expect(fillTab).toHaveBeenCalledWith(7, "1");
});

it("popup_asks_for_site_access_when_missing", async () => {
  let allowed = false;
  const tab = { id: 7, url: "https://github.com/login" };
  const askAccess = vi.fn(() => Promise.resolve(allowed));
  open(
    { status: state("ready"), tab_accounts: list },
    {
      // Without the access, the browser does not tell the address of the tab.
      activeTab: () => Promise.resolve(allowed ? tab : null),
      hasAccess: () => Promise.resolve(allowed),
      askAccess,
    },
  );
  const button = await screen.findByRole("button", { name: "Autoriser" });
  // Refused: still there.
  button.click();
  await waitFor(() => expect(askAccess).toHaveBeenCalledTimes(1));
  allowed = true;
  (await screen.findByRole("button", { name: "Autoriser" })).click();
  await screen.findByRole("button", { name: /GitHub/ });
});

it("popup_says_when_nothing_was_filled", async () => {
  for (const [answer, text] of [
    ["no_field", /aucun champ de connexion/i],
    ["no_script", /Rechargez la page/],
    ["confirm_in_cipher", /Répondez dans Cipher/],
    ["too_many", /Attendez une minute/],
  ] as const) {
    document.body.innerHTML = "";
    const deps = open(
      { status: state("ready"), tab_accounts: list },
      { fillTab: () => Promise.resolve({ type: answer }) },
    );
    (await screen.findByRole("button", { name: /GitHub/ })).click();
    await screen.findByText(text);
    expect(deps.close).not.toHaveBeenCalled();
  }
});

it("popup_offers_to_open_cipher_when_closed_or_locked", async () => {
  for (const [name, text] of [
    ["closed", "Cipher est fermé"],
    ["locked", "Cipher est verrouillé"],
  ]) {
    document.body.innerHTML = "";
    const deps = open({ status: state(name), open: { type: "opened" } });
    await screen.findByText(text);
    screen.getByRole("button", { name: "Ouvrir Cipher" }).click();
    await waitFor(() => expect(deps.close).toHaveBeenCalled());
    expect(sent[1]).toEqual({ type: "open" });
  }
});

it("popup_explains_what_to_do_first", async () => {
  open({ status: state("missing") });
  await screen.findByText(/Réglages › Navigateurs/);
  document.body.innerHTML = "";
  const deps = open({ status: state("unlinked") });
  (await screen.findByRole("button", { name: "Relier à Cipher" })).click();
  expect(deps.openLinkPage).toHaveBeenCalled();
});

it("popup_says_when_the_site_has_no_account_or_cannot_be_filled", async () => {
  open({ status: state("ready"), tab_accounts: { type: "accounts", accounts: [] } });
  await screen.findByText("Aucun compte pour github.com.");
  document.body.innerHTML = "";
  open(
    { status: state("ready") },
    { activeTab: () => Promise.resolve({ id: 1, url: "chrome://settings" }) },
  );
  await screen.findByText("Cette page ne peut pas être remplie.");
});

it("link_page_shows_the_code_then_the_result", async () => {
  const answers: Record<string, unknown> = {
    link: { type: "link_code", code: "123456" },
    link_state: { type: "link_code", code: "123456" },
  };
  open(answers, { linking: true });
  await screen.findByText("123 456");
  answers.link_state = { type: "linked" };
  await screen.findByText("Navigateur relié", {}, { timeout: 3000 });
  document.body.innerHTML = "";
  open({ link: state("closed") }, { linking: true });
  await screen.findByText("Cipher est fermé");
  document.body.innerHTML = "";
  // Another browser is being linked.
  open({ link: { type: "error", code: "refused" } }, { linking: true });
  await screen.findByText(/Une autre demande attend dans Cipher/);
  screen.getByRole("button", { name: "Recommencer" });
});
