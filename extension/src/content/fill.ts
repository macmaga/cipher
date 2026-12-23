import { isUsable, type Login } from "./fields";

/**
 * Writes like the user would: the page's own code sees the new value (React and others replace
 * the setter of the element, so the one of the browser is used).
 */
function write(input: HTMLInputElement, value: string) {
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Everything is checked again: the page may have changed since the click. Never submits. */
export function fillLogin(
  { username, password }: Login,
  secret: { username: string; password: string },
): boolean {
  let filled = false;
  if (username && username.type !== "password" && secret.username !== "" && isUsable(username)) {
    write(username, secret.username);
    filled = true;
  }
  if (password?.type === "password" && isUsable(password)) {
    write(password, secret.password);
    filled = true;
  }
  return filled;
}
