import { describe, expect, it, vi } from "vitest";
import { findLogin, findPageLogin } from "../src/content/fields";
import { fillLogin } from "../src/content/fill";
import { simulateLayout } from "./layout";

simulateLayout();

const page = (html: string) => (document.body.innerHTML = html);
const el = (id: string) => document.getElementById(id) as HTMLInputElement;
const secret = { username: "jean", password: "s3cret" };

describe("findLogin", () => {
  it("finds_login_in_one_page_and_two_page_forms", () => {
    page(`<form><input id="u" type="email"><input id="p" type="password"></form>`);
    for (const id of ["u", "p"]) {
      expect(findLogin(el(id))).toEqual({ username: el("u"), password: el("p") });
    }
    page(`<form><input id="u" autocomplete="username"></form>`);
    expect(findLogin(el("u"))).toEqual({ username: el("u") });
    page(`<form action="/login"><input id="u" name="email" type="email"></form>`);
    expect(findLogin(el("u"))).toEqual({ username: el("u") });
    page(`<form><input type="hidden" value="jean"><input id="p" type="password"></form>`);
    expect(findLogin(el("p"))).toEqual({ password: el("p") });
  });

  it("finds_fields_without_a_form", () => {
    page(`<header><input id="s" name="q"></header>
      <div><div><input id="u"></div><div><input id="p" type="password"></div></div>`);
    expect(findLogin(el("u"))).toEqual({ username: el("u"), password: el("p") });
    expect(findLogin(el("p"))).toEqual({ username: el("u"), password: el("p") });
    expect(findLogin(el("s"))).toBeNull();
  });

  it("a_search_box_never_gets_the_user_name", () => {
    page(`<header><input id="s" name="q"></header><div><input id="p" type="password"></div>`);
    expect(findLogin(el("p"))).toEqual({ password: el("p") });
    page(`<div role="search"><input id="s"></div><div><input id="p" type="password"></div>`);
    expect(findLogin(el("p"))).toEqual({ password: el("p") });
    // Nor the field of another form.
    page(`<form><input id="s" name="city"></form><div><input id="p" type="password"></div>`);
    expect(findLogin(el("p"))).toEqual({ password: el("p") });
  });

  it("no_menu_on_new_password_fields", () => {
    page(`<form><input id="u" autocomplete="username">
      <input id="p" type="password" autocomplete="new-password"></form>`);
    expect(findLogin(el("u"))).toBeNull();
    expect(findLogin(el("p"))).toBeNull();
    page(`<form><input id="u"><input id="p" type="password"><input id="q" type="password"></form>`);
    for (const id of ["u", "p", "q"]) expect(findLogin(el(id))).toBeNull();
    page(`<form><input id="p" type="password" autocomplete="one-time-code"></form>`);
    expect(findLogin(el("p"))).toBeNull();
  });

  it("search_and_newsletter_fields_are_ignored", () => {
    page(`<form action="/search"><input id="a" type="search"><input id="b" name="q"></form>
      <form id="newsletter"><input id="c" type="email" name="email"></form>
      <form><input id="d" type="email" name="email" placeholder="Votre e-mail"></form>
      <form><input id="e" type="checkbox"><textarea id="f"></textarea></form>
      <form action="/login"><input id="g" name="search_login"></form>`);
    for (const id of ["a", "b", "c", "d", "e", "g"]) expect(findLogin(el(id))).toBeNull();
    expect(findLogin(document.getElementById("f")!)).toBeNull();
  });

  it("only_the_name_field_next_to_the_password_counts", () => {
    page(`<form><input id="company"><input id="u"><input id="p" type="password">
      <input id="after"></form>`);
    expect(findLogin(el("company"))).toBeNull();
    expect(findLogin(el("after"))).toBeNull();
    expect(findLogin(el("u"))).toEqual({ username: el("u"), password: el("p") });
  });

  it("page_login_prefers_the_password_then_a_name_field", () => {
    page(`<form><input name="q"></form><form><input id="u"><input id="p" type="password"></form>`);
    expect(findPageLogin()).toEqual({ username: el("u"), password: el("p") });
    page(`<form><input id="u" autocomplete="username"></form>`);
    expect(findPageLogin()).toEqual({ username: el("u") });
    page(`<p>Rien</p>`);
    expect(findPageLogin()).toBeNull();
  });
});

describe("fillLogin", () => {
  it("hidden_or_tiny_fields_are_never_filled", () => {
    for (const hidden of [
      `style="display:none"`,
      `style="visibility:hidden"`,
      `style="opacity:0.05"`,
      `data-rect="100,100,3,3"`,
      `data-rect="-5000,100,240,32"`,
      `disabled`,
      `readonly`,
    ]) {
      page(`<form><input id="u"><input id="p" type="password" ${hidden}></form>`);
      expect(findLogin(el("u"))?.password).toBeUndefined();
      expect(fillLogin({ username: el("u"), password: el("p") }, secret)).toBe(true);
      expect(el("p").value).toBe("");
    }
    page(`<div style="opacity:0"><input id="p" type="password"></div>`);
    expect(findLogin(el("p"))).toBeNull();
    expect(fillLogin({ password: el("p") }, secret)).toBe(false);
  });

  it("password_only_goes_to_a_password_field", () => {
    page(`<form><input id="u"><input id="p" type="password"></form>`);
    const login = findLogin(el("u"))!;
    // Changed by the page between the click and the answer.
    el("p").type = "text";
    fillLogin(login, secret);
    expect(el("p").value).toBe("");
    page(`<form><input id="u"><input id="p" type="password"></form>`);
    fillLogin({ username: el("p"), password: el("u") }, secret);
    expect([el("u").value, el("p").value]).toEqual(["", ""]);
  });

  it("react_like_fields_keep_the_value", () => {
    page(`<form><input id="u"><input id="p" type="password"></form>`);
    const input = el("p");
    // React replaces the setter of the element and ignores an event without a new value.
    const own = vi.fn();
    Object.defineProperty(input, "value", { configurable: true, set: own, get: () => "" });
    const events: string[] = [];
    for (const name of ["input", "change"]) {
      document.body.addEventListener(name, (e) =>
        events.push(`${name}:${(e.target as Element).id}`),
      );
    }
    expect(fillLogin(findLogin(el("u"))!, secret)).toBe(true);
    expect(own).not.toHaveBeenCalled();
    delete (input as { value?: string }).value;
    expect(input.value).toBe("s3cret");
    expect(events).toEqual(["input:u", "change:u", "input:p", "change:p"]);
  });

  it("form_is_never_submitted", () => {
    page(`<form><input id="u"><input id="p" type="password"><button>OK</button></form>`);
    const submitted = vi.fn((e: Event) => e.preventDefault());
    document.addEventListener("submit", submitted);
    fillLogin(findLogin(el("u"))!, secret);
    expect(submitted).not.toHaveBeenCalled();
  });

  it("an_account_without_a_name_keeps_the_typed_one", () => {
    page(`<form><input id="u" value="déjà"><input id="p" type="password"></form>`);
    fillLogin(findLogin(el("u"))!, { username: "", password: "x" });
    expect(el("u").value).toBe("déjà");
  });
});
