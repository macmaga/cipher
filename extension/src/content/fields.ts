// Finds the fields of a login form. When in doubt: nothing, the page is left alone.

export interface Login {
  username?: HTMLInputElement;
  password?: HTMLInputElement;
}

const NAME_TYPES = ["text", "email", "tel"];
const LOGIN_WORDS =
  /log.?in|sign.?in|log.?on|connexion|connect|auth|identif|user.?name|utilisateur/i;
const OTHER_WORDS =
  /search|recherche|newsletter|subscri|abonn|coupon|promo|captcha|sign.?up|regist|inscri/i;

const SEARCH_NAME = /^(q|query|s)$/i;

const autocomplete = (input: HTMLInputElement) =>
  (input.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
const has = (input: HTMLInputElement, ...tokens: string[]) =>
  autocomplete(input).some((token) => tokens.includes(token));

const parentOf = (el: Element): Element | null =>
  el.parentElement ??
  (el.getRootNode() instanceof ShadowRoot ? (el.getRootNode() as ShadowRoot).host : null);

/** Seen by the user, and accepting text. */
export function isUsable(input: HTMLInputElement): boolean {
  if (!input.isConnected || input.disabled || input.readOnly) return false;
  if (!input.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }))
    return false;
  const { left, top, right, bottom, width, height } = input.getBoundingClientRect();
  if (width < 30 || height < 10) return false;
  // Out of the page, where scrolling never goes.
  if (right + window.scrollX <= 0 || bottom + window.scrollY <= 0) return false;
  if (left > Math.max(innerWidth, document.documentElement.scrollWidth)) return false;
  if (top > Math.max(innerHeight, document.documentElement.scrollHeight)) return false;
  let opacity = 1;
  for (let el: Element | null = input; el !== null; el = parentOf(el)) {
    // Empty where no style is computed.
    opacity *= Number.parseFloat(getComputedStyle(el).opacity || "1");
  }
  return opacity >= 0.3;
}

const isPassword = (input: HTMLInputElement) => input.type === "password";
const isName = (input: HTMLInputElement) =>
  NAME_TYPES.includes(input.type) &&
  input.getAttribute("role") !== "searchbox" &&
  input.closest("[role=search], search") === null &&
  !SEARCH_NAME.test(input.name) &&
  !has(input, "one-time-code", "new-password") &&
  !OTHER_WORDS.test(`${input.name} ${input.id}`);

const inputsIn = (scope: ParentNode) =>
  [...scope.querySelectorAll("input")].filter((i) => (isPassword(i) || isName(i)) && isUsable(i));

/** The fields that go with `from`: never those of another form. */
const inputsWith = (from: HTMLInputElement, scope: ParentNode) =>
  inputsIn(scope).filter((i) => i.form === from.form);

/** The form, or without one the smallest part of the page that holds a password and a name. */
function scopeOf(from: HTMLInputElement): ParentNode {
  if (from.form !== null) return from.form;
  let scope: Element = from;
  for (let el = from.parentElement; el !== null; el = el.parentElement) {
    scope = el;
    const inputs = inputsWith(from, el);
    if (inputs.some(isPassword) && inputs.some(isName)) break;
  }
  return scope;
}

/** The name alone, on the first page of a login in two pages. */
function isLoginName(input: HTMLInputElement): boolean {
  if (has(input, "username", "webauthn")) return true;
  const { form } = input;
  const around =
    form === null ? "" : `${form.getAttribute("action") ?? ""} ${form.id} ${form.className}`;
  const words = `${around} ${input.placeholder}`;
  if (OTHER_WORDS.test(words)) return false;
  return LOGIN_WORDS.test(`${words} ${input.name} ${input.id} ${location.pathname}`);
}

/** The login `from` belongs to, or null when it is not a login. */
export function findLogin(from: Element): Login | null {
  if (!(from instanceof HTMLInputElement) || !isUsable(from)) return null;
  if (!isPassword(from) && !isName(from)) return null;
  const inputs = inputsWith(from, scopeOf(from));
  const passwords = inputs.filter(isPassword);
  if (passwords.length === 0) {
    // A new password, hidden for now, is asked by the same form.
    const all = from.form?.querySelectorAll<HTMLInputElement>("input[type=password]") ?? [];
    if ([...all].some((p) => has(p, "new-password"))) return null;
    return isLoginName(from) ? { username: from } : null;
  }
  // Two passwords: an account being made, or a password being changed.
  if (passwords.length > 1 || has(passwords[0], "new-password", "one-time-code")) return null;
  const [password] = passwords;
  const username = inputs.slice(0, inputs.indexOf(password)).at(-1);
  if (from !== password && from !== username) return null;
  return username === undefined ? { password } : { username, password };
}

/** For the toolbar window: the login of the field in use, else the first one of the page. */
export function findPageLogin(): Login | null {
  const active = document.activeElement;
  const inputs = inputsIn(document);
  const ordered = [...inputs.filter(isPassword), ...inputs.filter((i) => !isPassword(i))];
  for (const candidate of active === null ? ordered : [active, ...ordered]) {
    const login = findLogin(candidate);
    if (login !== null) return login;
  }
  return null;
}
