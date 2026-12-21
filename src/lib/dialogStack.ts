/**
 * Open dialogs, bottom to top. `useDialogFocus` pushes a token per open dialog (only the top
 * one reacts to Escape and Tab); the global shortcuts stay off while any is open.
 */
const stack: object[] = [];

/** Registers a newly opened dialog and returns its token. */
export function pushDialog(): object {
  const token = {};
  stack.push(token);
  return token;
}

/** Removes a dialog, wherever it is in the stack (no-op if already removed). */
export function popDialog(token: object): void {
  const index = stack.indexOf(token);
  if (index !== -1) stack.splice(index, 1);
}

export function isTopDialog(token: object): boolean {
  return stack[stack.length - 1] === token;
}

/** True while any dialog, sheet or the settings panel is open. */
export function hasOpenDialog(): boolean {
  return stack.length > 0;
}
