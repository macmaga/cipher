import { format, siteName, t } from "../i18n";
import type { Answer, FillResult, PageMessage, Send } from "../protocol";
import { findLogin, findPageLogin, type Login } from "./fields";
import { fillLogin } from "./fill";
import { events } from "./guard";
import { currentMenu, openMenu, type MenuContent } from "./menu";

/** Asks Cipher for one account and fills it. The browser tells Cipher which page asks. */
async function fill(login: Login, id: string, send: Send<PageMessage>): Promise<FillResult> {
  const answer = await send({ type: "fill", id });
  switch (answer?.type) {
    case "credentials":
      return fillLogin(login, answer) ? "filled" : "no_field";
    case "confirm_in_cipher":
      return "confirm_in_cipher";
    case "state":
      return answer.state === "locked" || answer.state === "closed" ? answer.state : "refused";
    case "error":
      return answer.code;
    default:
      return "refused";
  }
}

export async function fillFromToolbar(
  id: string,
  send: Send<PageMessage>,
): Promise<{ type: FillResult }> {
  currentMenu()?.close();
  const login = findPageLogin();
  return { type: login === null ? "no_field" : await fill(login, id, send) };
}

/** The element in use, inside the parts of the page that hide their own (open roots). */
function focused(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** Shows the menu after a real click in a login field, or the down arrow. */
export function startContent(send: Send<PageMessage>): () => void {
  /** Field and number of the last question: a late answer shows nothing. */
  let asking = 0;

  function showLocked(field: HTMLInputElement, state: "locked" | "closed") {
    const content: MenuContent = {
      label: t.accounts,
      message: state === "locked" ? t.locked : t.closed,
      items: [{ title: t.openCipher, details: [] }],
    };
    openMenu(field, content, () => void send({ type: "open" }));
  }

  const say = (field: HTMLInputElement, message: string) =>
    openMenu(field, { label: t.accounts, message, items: [] }, () => {});

  async function pick(field: HTMLInputElement, login: Login, id: string) {
    const result = await fill(login, id, send);
    if (focused() !== field) return;
    if (result === "locked" || result === "closed") showLocked(field, result);
    else if (result === "too_many") say(field, t.tooMany);
    else if (result === "refused") say(field, t.refused);
    else if (result === "confirm_in_cipher") say(field, t.confirmInCipher);
  }

  function show(field: HTMLInputElement, login: Login, answer: Answer | null) {
    if (answer?.type === "state" && (answer.state === "locked" || answer.state === "closed")) {
      return showLocked(field, answer.state);
    }
    if (answer?.type !== "accounts" || answer.accounts.length === 0) return;
    const { accounts } = answer;
    const items = accounts.map((a) => ({
      title: a.title,
      details: [a.username, a.exact ? "" : format(t.savedFor, { site: siteName(a.url) })].filter(
        (text) => text !== "",
      ),
    }));
    openMenu(field, { label: t.accounts, items }, (i) => void pick(field, login, accounts[i].id));
  }

  async function offer(field: Element | undefined) {
    if (!(field instanceof HTMLInputElement)) return;
    const login = findLogin(field);
    if (login === null) return;
    const question = ++asking;
    const answer = await send({ type: "accounts" });
    if (question !== asking || focused() !== field) return;
    show(field, login, answer);
  }

  // Without the extension's background (just updated or removed), nothing is shown.
  const onClick = (event: Event) => {
    if (events.isReal(event)) offer(event.composedPath()[0] as Element).catch(() => {});
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "ArrowDown" || currentMenu() !== null || !events.isReal(event)) return;
    offer(event.composedPath()[0] as Element).catch(() => {});
  };
  window.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKey, true);
  return () => {
    asking++;
    currentMenu()?.close();
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("keydown", onKey, true);
  };
}
