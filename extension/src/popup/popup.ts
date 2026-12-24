// The toolbar window, and the page that shows the code when linking.
import { format, siteName, t } from "../i18n";
import type { Account, Answer, FillResult, OwnMessage, Send } from "../protocol";

export interface PopupDeps {
  send: Send<OwnMessage>;
  activeTab: () => Promise<{ id: number; url: string } | null>;
  /** Asks the page of a tab to fill an account. */
  fillTab: (tabId: number, id: string) => Promise<{ type: FillResult }>;
  /** In a tab: the toolbar window closes as soon as Cipher comes to the front. */
  openLinkPage: () => void;
  /** Whether the extension may see web pages; without it, a tab has no address. */
  hasAccess: () => Promise<boolean>;
  askAccess: () => Promise<boolean>;
  close: () => void;
  /** True in that tab. */
  linking: boolean;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const el = element("button", "primary", text);
  el.type = "button";
  el.addEventListener("click", onClick);
  return el;
}

export async function startPopup(body: HTMLElement, deps: PopupDeps): Promise<void> {
  document.documentElement.lang = "fr";
  const main = element("main");
  main.setAttribute("aria-live", "polite");
  body.append(main);
  const show = (title: string, ...rest: Node[]) =>
    main.replaceChildren(element("h1", "", title), ...rest);
  const text = (value: string) => element("p", "", value);

  const openCipher = () =>
    button(t.openCipher, () => {
      void deps.send({ type: "open" }).then((answer) => {
        if (answer?.type === "opened") deps.close();
        else show(t.missingTitle, text(t.missingText));
      });
    });

  function showState(answer: Answer | null) {
    switch (answer?.type === "state" ? answer.state : null) {
      case "closed":
        return show(t.closed, openCipher());
      case "locked":
        return show(t.locked, openCipher());
      case "unlinked":
        return show(t.unlinkedTitle, text(t.unlinkedText), button(t.link, deps.openLinkPage));
      case "missing":
        return show(t.missingTitle, text(t.missingText));
      default:
        return show(t.accounts, text(t.unavailable));
    }
  }

  function accountButton(account: Account, onPick: () => void): HTMLLIElement {
    const item = element("li");
    const pick = element("button", "account");
    pick.type = "button";
    pick.append(element("span", "title", account.title));
    if (account.username !== "") pick.append(element("span", "detail", account.username));
    if (!account.exact) {
      pick.append(element("span", "detail", format(t.savedFor, { site: siteName(account.url) })));
    }
    pick.addEventListener("click", onPick);
    item.append(pick);
    return item;
  }

  function showAccess() {
    show(
      t.accessTitle,
      text(t.accessText),
      button(t.allow, () => {
        void deps.askAccess().then((allowed) => (allowed ? showAccounts() : showAccess()));
      }),
    );
  }

  async function showAccounts() {
    const tab = await deps.activeTab();
    const url = URL.parse(tab?.url ?? "");
    if (tab === null || (url?.protocol !== "https:" && url?.protocol !== "http:")) {
      return (await deps.hasAccess()) ? show(t.accounts, text(t.badPage)) : showAccess();
    }
    const answer = await deps.send({ type: "tab_accounts", page: url.origin });
    if (answer?.type !== "accounts") return showState(answer);
    if (answer.accounts.length === 0) {
      return show(t.accounts, text(format(t.noAccount, { site: url.host })));
    }
    const list = element("ul");
    const pick = async (id: string) => {
      const { type } = await deps.fillTab(tab.id, id);
      if (type === "filled") return deps.close();
      if (type === "locked" || type === "closed") return showState({ type: "state", state: type });
      const messages = {
        no_field: t.noField,
        no_script: t.noScript,
        confirm_in_cipher: t.confirmInCipher,
        too_many: t.tooMany,
        refused: t.refused,
      };
      show(t.accounts, text(messages[type]));
    };
    list.append(...answer.accounts.map((a) => accountButton(a, () => void pick(a.id))));
    show(t.accounts, list);
  }

  async function link() {
    const answer = await deps.send({ type: "link" });
    if (answer?.type === "error") {
      return show(
        t.linkTitle,
        text(t.linkBusy),
        button(t.retry, () => void link()),
      );
    }
    if (answer?.type !== "link_code") return showState(answer);
    const code = element("p", "code", answer.code.replace(/(\d{3})(?=\d)/g, "$1 "));
    show(t.linkTitle, text(t.linkText), code, text(t.linkLocked));
    const follow = async () => {
      const now = await deps.send({ type: "link_state" });
      if (now?.type === "link_code") return void setTimeout(() => void follow(), 700);
      if (now?.type === "linked") return show(t.linkedTitle, text(t.linkedText));
      show(
        t.refusedTitle,
        text(t.refusedText),
        button(t.retry, () => void link()),
      );
    };
    await follow();
  }

  if (deps.linking) return link();
  const status = await deps.send({ type: "status" });
  if (status?.type === "state" && status.state === "ready") return showAccounts();
  showState(status);
}
