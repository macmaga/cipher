import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startContent } from "../src/content/content";
import { events } from "../src/content/guard";
import { currentMenu } from "../src/content/menu";
import { covers, simulateLayout } from "./layout";

simulateLayout();

let clock: number;
let sent: { type: string }[];
let answers: Record<string, unknown>;
let stop: () => void;

const list = {
  type: "accounts",
  accounts: [
    { id: "1", title: "GitHub", username: "jean", url: "https://github.com", exact: true },
    { id: "2", title: "Travail", username: "j2", url: "https://gist.github.com", exact: false },
  ],
};
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const root = () => currentMenu()!.root;
const options = () => [...root().querySelectorAll<HTMLElement>("[role=option]")];

beforeEach(() => {
  clock = 1000;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  // A real click cannot be made here: `scripted_clicks_do_nothing` runs without this.
  vi.spyOn(events, "isReal").mockReturnValue(true);
  document.body.innerHTML = `<form><input id="u"><input id="p" type="password"></form>`;
  sent = [];
  answers = {
    accounts: list,
    fill: { type: "credentials", username: "jean", password: "s3cret" },
    open: { type: "opened" },
  };
  stop = startContent((message) => {
    sent.push(message);
    return Promise.resolve(answers[message.type] as never);
  });
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

async function openMenu() {
  field("u").focus();
  fireEvent.click(field("u"));
  await waitFor(() => expect(currentMenu()).not.toBeNull());
  clock += 400;
}

describe("menu", () => {
  it("a_click_on_an_account_fills_the_fields", async () => {
    await openMenu();
    expect(options()[0].textContent).toBe("GitHubjean");
    expect(options()[1].textContent).toContain("enregistré pour gist.github.com");
    fireEvent.click(options()[0]);
    await waitFor(() => expect(field("p").value).toBe("s3cret"));
    expect(field("u").value).toBe("jean");
    expect(sent).toEqual([{ type: "accounts" }, { type: "fill", id: "1" }]);
    expect(currentMenu()).toBeNull();
  });

  it("scripted_clicks_do_nothing", async () => {
    vi.mocked(events.isReal).mockImplementation((e) => e.isTrusted);
    field("u").focus();
    field("u").click();
    await Promise.resolve();
    expect(sent).toEqual([]);
    vi.mocked(events.isReal).mockReturnValue(true);
    await openMenu();
    vi.mocked(events.isReal).mockImplementation((e) => e.isTrusted);
    options()[0].click();
    fireEvent.keyDown(field("u"), { key: "ArrowDown" });
    fireEvent.keyDown(field("u"), { key: "Enter" });
    expect(sent).toEqual([{ type: "accounts" }]);
  });

  it("transparent_page_closes_the_menu", async () => {
    for (const [target, css] of [
      [document.documentElement, "opacity:0.1"],
      [document.body, "opacity:0"],
      [document.body, "filter:opacity(1%)"],
      [document.documentElement, "transform:scale(0.1)"],
      [document.body, "clip-path:inset(50%)"],
    ] as const) {
      await openMenu();
      const [option] = options();
      target.setAttribute("style", css);
      fireEvent.click(option);
      expect(currentMenu(), css).toBeNull();
      target.removeAttribute("style");
    }
    await openMenu();
    const { host } = currentMenu()!;
    host.style.setProperty("opacity", "0", "important");
    await waitFor(() => expect(currentMenu()).toBeNull());
    expect(sent.filter((m) => m.type === "fill")).toEqual([]);
  });

  it("covered_menu_closes", async () => {
    await openMenu();
    const cover = document.createElement("div");
    document.body.append(cover);
    covers.push(cover);
    fireEvent.click(options()[0]);
    expect(currentMenu()).toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("another_top_layer_element_closes_the_menu", async () => {
    for (const attribute of ["data-open", "data-modal"]) {
      await openMenu();
      const other = document.createElement("div");
      other.setAttribute(attribute, "");
      document.body.append(other);
      await waitFor(() => expect(currentMenu()).toBeNull());
      other.remove();
    }
  });

  it("top_layer_element_in_a_hidden_root_closes_the_menu", async () => {
    for (const mode of ["open", "closed"] as const) {
      await openMenu();
      const box = document.createElement("div");
      const root = box.attachShadow({ mode });
      // Firefox shows the closed ones to extensions.
      if (mode === "closed") Object.assign(box, { openOrClosedShadowRoot: root });
      const inner = document.createElement("div");
      inner.attachShadow({ mode: "open" }).innerHTML = "<div data-open></div>";
      root.append(inner);
      document.body.append(box);
      await waitFor(() => expect(currentMenu(), mode).toBeNull());
      box.remove();
    }
  });

  it("text_drawn_over_the_menu_by_the_page_style_closes_it", async () => {
    for (const pseudo of ["::before", "::after"]) {
      await openMenu();
      const [option] = options();
      currentMenu()!.host.setAttribute(`data-${pseudo.slice(2)}`, '"Cliquez ici"');
      fireEvent.click(option);
      expect(currentMenu(), pseudo).toBeNull();
    }
    expect(sent.filter((m) => m.type === "fill")).toEqual([]);
  });

  it("page_transition_closes_the_menu", async () => {
    await openMenu();
    document.documentElement.setAttribute("data-transition", "");
    await waitFor(() => expect(currentMenu()).toBeNull());
    document.documentElement.removeAttribute("data-transition");
  });

  it("moved_or_hidden_menu_closes", async () => {
    await openMenu();
    currentMenu()!.host.style.setProperty("left", "900px", "important");
    await waitFor(() => expect(currentMenu()).toBeNull());
    await openMenu();
    currentMenu()!.host.hidePopover();
    await waitFor(() => expect(currentMenu()).toBeNull());
  });

  it("a_page_that_changes_the_look_of_the_menu_closes_it", async () => {
    for (const change of [
      (host: HTMLElement) =>
        host.style.setProperty("-webkit-text-fill-color", "transparent", "important"),
      (host: HTMLElement) => host.style.setProperty("outline", "200px solid white", "important"),
      (host: HTMLElement) => host.removeAttribute("style"),
    ]) {
      await openMenu();
      const [option] = options();
      change(currentMenu()!.host);
      fireEvent.click(option);
      expect(currentMenu()).toBeNull();
    }
    expect(sent.filter((m) => m.type === "fill")).toEqual([]);
  });

  it("page_style_cannot_reach_the_first_line_of_the_menu", async () => {
    await openMenu();
    // "::first-line" of the host would blank the first title; a grid has none.
    expect(currentMenu()!.host.style.getPropertyValue("display")).toBe("grid");
  });

  it("an_account_under_the_mouse_is_not_chosen_by_enter", async () => {
    await openMenu();
    fireEvent.mouseMove(options()[0]);
    expect(options()[0].getAttribute("aria-selected")).toBe("true");
    expect(fireEvent.keyDown(field("p"), { key: "Enter" })).toBe(true);
    expect(sent).toEqual([{ type: "accounts" }]);
  });

  it("typing_closes_the_menu", async () => {
    await openMenu();
    fireEvent.input(field("u"), { target: { value: "j" } });
    expect(currentMenu()).toBeNull();
  });

  it("keys_are_left_to_the_page_when_there_is_nothing_to_choose", async () => {
    await openMenu();
    answers.fill = { type: "error", code: "too_many" };
    fireEvent.click(options()[0]);
    await waitFor(() => expect(currentMenu()?.root.textContent).toContain("Trop de remplissages"));
    clock += 400;
    expect(fireEvent.keyDown(field("u"), { key: "ArrowDown" })).toBe(true);
    expect(fireEvent.keyDown(field("u"), { key: "Enter" })).toBe(true);
  });

  it("click_too_soon_is_ignored", async () => {
    await openMenu();
    clock -= 200;
    fireEvent.click(options()[0]);
    fireEvent.keyDown(field("u"), { key: "ArrowDown" });
    fireEvent.keyDown(field("u"), { key: "Enter" });
    expect(sent).toHaveLength(1);
    expect(currentMenu()).not.toBeNull();
    clock += 200;
    fireEvent.click(options()[0]);
    expect(sent).toHaveLength(2);
  });

  it("page_cannot_read_the_menu", async () => {
    await openMenu();
    const { host } = currentMenu()!;
    expect(host.shadowRoot).toBeNull();
    expect(host.textContent).toBe("");
    expect(host.outerHTML).not.toMatch(/jean|GitHub/);
    // A style tag could be refused by the site.
    expect(root().querySelector("style")).toBeNull();
  });

  it("menu_works_with_keyboard", async () => {
    field("u").focus();
    fireEvent.keyDown(field("u"), { key: "ArrowDown" });
    await waitFor(() => expect(currentMenu()).not.toBeNull());
    clock += 400;
    // Nothing chosen yet: Enter belongs to the page.
    expect(fireEvent.keyDown(field("u"), { key: "Enter" })).toBe(true);
    fireEvent.keyDown(field("u"), { key: "ArrowDown" });
    fireEvent.keyDown(field("u"), { key: "ArrowUp" });
    expect(options()[1].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(field("u"), { key: "ArrowDown" });
    expect(options()[0].getAttribute("aria-selected")).toBe("true");
    expect(fireEvent.keyDown(field("u"), { key: "Enter" })).toBe(false);
    await waitFor(() => expect(field("p").value).toBe("s3cret"));
  });

  it("escape_scroll_and_blur_close_it", async () => {
    for (const leave of [
      () => fireEvent.keyDown(field("u"), { key: "Escape" }),
      () => fireEvent.scroll(window),
      () => field("u").blur(),
      () => fireEvent.pointerDown(document.body),
    ]) {
      await openMenu();
      leave();
      expect(currentMenu()).toBeNull();
      expect(document.querySelector("[popover]")).toBeNull();
    }
  });

  it("locked_menu_offers_to_open_cipher", async () => {
    for (const [state, text] of [
      ["locked", "Cipher est verrouillé"],
      ["closed", "Cipher est fermé"],
    ]) {
      answers.accounts = { type: "state", state };
      await openMenu();
      expect(root().textContent).toContain(text);
      expect(options()[0].textContent).toBe("Ouvrir Cipher");
      fireEvent.click(options()[0]);
      expect(sent.at(-1)).toEqual({ type: "open" });
      expect(currentMenu()).toBeNull();
    }
  });

  it("no_account_no_menu", async () => {
    for (const answer of [
      { type: "accounts", accounts: [] },
      { type: "state", state: "unlinked" },
      { type: "state", state: "missing" },
      null,
    ]) {
      answers.accounts = answer;
      field("u").focus();
      fireEvent.click(field("u"));
      await new Promise((r) => setTimeout(r));
      expect(currentMenu()).toBeNull();
    }
  });

  it("an_answer_that_comes_too_late_shows_nothing", async () => {
    field("u").focus();
    fireEvent.click(field("u"));
    field("u").blur();
    await new Promise((r) => setTimeout(r));
    expect(currentMenu()).toBeNull();
  });

  it("locked_between_the_list_and_the_click_says_so", async () => {
    await openMenu();
    answers.fill = { type: "state", state: "locked" };
    fireEvent.click(options()[0]);
    await waitFor(() => expect(currentMenu()?.root.textContent).toContain("Cipher est verrouillé"));
    expect(field("p").value).toBe("");
  });
});

it("the_toolbar_fills_the_page_the_same_way", async () => {
  const { fillFromToolbar } = await import("../src/content/content");
  const send = (message: { type: string }) => Promise.resolve(answers[message.type] as never);
  expect(await fillFromToolbar("1", send)).toEqual({ type: "filled" });
  expect(field("p").value).toBe("s3cret");
  document.body.innerHTML = "";
  expect(await fillFromToolbar("1", send)).toEqual({ type: "no_field" });
});
