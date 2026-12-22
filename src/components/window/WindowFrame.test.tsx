import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClientProvider } from "../../lib/ClientContext";
import type { CloseOutcome, WindowButtonsLook } from "../../lib/api";
import type { ApiClient } from "../../lib/client";
import { createDemoClient } from "../../lib/demoClient";
import { WindowControlsProvider } from "../../lib/WindowControlsContext";
import type { WindowControls } from "../../lib/window";
import type { Platform } from "../../lib/platform";
import { WindowFrame } from "./WindowFrame";

afterEach(() => {
  vi.restoreAllMocks();
});

function setup(
  opts: {
    platform?: Platform;
    windowStyle?: "transparent" | "opaque";
    buttons?: WindowButtonsLook;
    lockOnMinimize?: boolean;
    closeOutcome?: CloseOutcome;
  } = {},
) {
  let emitFocus: (focused: boolean) => void = () => {};
  const client: ApiClient = createDemoClient({ password: "password-1", delayMs: 0 });
  const realGetPreferences = client.getPreferences;
  const prefs = vi
    .spyOn(client, "getPreferences")
    .mockImplementation(() =>
      realGetPreferences().then((p) => ({ ...p, lockOnMinimize: opts.lockOnMinimize ?? false })),
    );
  const clientSpies = {
    closeMainWindow: vi
      .spyOn(client, "closeMainWindow")
      .mockResolvedValue(opts.closeOutcome ?? "quit"),
    lockVault: vi.spyOn(client, "lockVault").mockResolvedValue(undefined),
    getPreferences: prefs,
  };
  const spies = {
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    isMaximized: vi.fn().mockResolvedValue(false),
    isFullscreen: vi.fn().mockResolvedValue(false),
    setFullscreen: vi.fn().mockResolvedValue(undefined),
    show: vi.fn().mockResolvedValue(undefined),
    onResized: vi.fn().mockResolvedValue(() => {}),
    onFocusChanged: vi.fn().mockImplementation((cb: (focused: boolean) => void) => {
      emitFocus = cb;
      return Promise.resolve(() => {});
    }),
  };
  const controls: WindowControls = spies;
  const utils = render(
    <ClientProvider client={client}>
      <WindowControlsProvider controls={controls}>
        <WindowFrame
          platform={opts.platform ?? "windows"}
          windowStyle={opts.windowStyle}
          buttons={opts.buttons}
        >
          <main>content</main>
        </WindowFrame>
      </WindowControlsProvider>
    </ClientProvider>,
  );
  const frame = utils.container.firstElementChild as HTMLElement;
  const bar = frame.firstElementChild as HTMLElement;
  return {
    spies,
    clientSpies,
    frame,
    bar,
    user: userEvent.setup(),
    emit: (focused: boolean) => act(() => emitFocus(focused)),
  };
}

describe("WindowFrame", () => {
  it("shows the window on mount", async () => {
    const { spies } = setup();
    await waitFor(() => expect(spies.show).toHaveBeenCalledTimes(1));
  });

  // The flash: fading the content before the window leaves shows an empty page behind it.
  it.each(["Réduire", "Fermer"])("content_stays_drawn_on_%s", async (name) => {
    const { spies, clientSpies, frame, user } = setup({ closeOutcome: "hidden" });
    const styles: string[] = [];
    const observer = new MutationObserver(() => styles.push(frame.style.cssText));
    observer.observe(frame, { attributes: true, attributeFilter: ["style"] });
    await user.click(screen.getByRole("button", { name }));
    const left = name === "Réduire" ? spies.minimize : clientSpies.closeMainWindow;
    await waitFor(() => expect(left).toHaveBeenCalledTimes(1));
    observer.disconnect();
    expect(styles).toEqual([]);
    expect(frame.style.opacity).toBe("");
  });

  it("ignores_clicks_while_closing_then_accepts_them_again", async () => {
    let answer: (o: CloseOutcome) => void = () => {};
    const { clientSpies, user } = setup();
    clientSpies.closeMainWindow.mockImplementationOnce(
      () => new Promise<CloseOutcome>((r) => (answer = r)),
    );
    const close = screen.getByRole("button", { name: "Fermer" });
    await user.click(close);
    await user.click(close);
    expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1);
    await act(() => {
      answer("hidden");
      return Promise.resolve();
    });
    await user.click(close);
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(2));
  });

  it("works_again_after_a_failure", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { spies, clientSpies, user } = setup();
    spies.minimize.mockRejectedValueOnce(new Error("boom"));
    clientSpies.closeMainWindow.mockRejectedValueOnce(new Error("boom"));
    for (const name of ["Réduire", "Fermer"]) {
      await user.click(screen.getByRole("button", { name }));
      await user.click(screen.getByRole("button", { name }));
    }
    await waitFor(() => expect(consoleError).toHaveBeenCalledTimes(2));
    expect(spies.minimize).toHaveBeenCalledTimes(2);
    expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(2);
  });

  it("leaves lock on minimize to Rust (no front lock, no double lock)", async () => {
    const { spies, clientSpies, user } = setup({ lockOnMinimize: true });
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalledTimes(1));
    expect(clientSpies.lockVault).not.toHaveBeenCalled();
    expect(clientSpies.getPreferences).not.toHaveBeenCalled();
  });

  it("marks the frame inactive when the window loses focus", async () => {
    const { emit } = setup();
    expect(screen.getByRole("group")).not.toHaveAttribute("data-inactive");
    emit(false);
    await waitFor(() => expect(screen.getByRole("group")).toHaveAttribute("data-inactive"));
    emit(true);
    await waitFor(() => expect(screen.getByRole("group")).not.toHaveAttribute("data-inactive"));
  });

  it.each(["apple", "windows"] as const)(
    "%s_buttons_leave_hide_and_lock_on_minimize_to_rust",
    async (buttons) => {
      const { spies, clientSpies, user } = setup({
        buttons,
        lockOnMinimize: true,
        closeOutcome: "hidden",
      });
      await user.click(screen.getByRole("button", { name: "Réduire" }));
      await waitFor(() => expect(spies.minimize).toHaveBeenCalledTimes(1));
      await user.click(screen.getByRole("button", { name: "Fermer" }));
      await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1));
      expect(clientSpies.lockVault).not.toHaveBeenCalled();
    },
  );

  it("apple_buttons_sit_left_of_the_drag_area_and_windows_ones_right", () => {
    const side = (bar: HTMLElement) =>
      bar.firstElementChild === bar.querySelector('[role="group"]') ? "left" : "right";
    expect(side(setup({ buttons: "apple" }).bar)).toBe("left");
    expect(side(setup({ buttons: "windows" }).bar)).toBe("right");
  });

  it("title bar empty area is a Tauri drag region", () => {
    const { bar } = setup();
    expect(bar).toHaveAttribute("data-tauri-drag-region");
    expect(bar.querySelector("div[data-tauri-drag-region]")).not.toBeNull();
  });

  it("window buttons are not drag regions", () => {
    setup();
    for (const button of screen.getAllByRole("button")) {
      expect(button.tagName).toBe("BUTTON");
      expect(button).not.toHaveAttribute("data-tauri-drag-region");
    }
  });

  it("does not render HTML window buttons on macOS", () => {
    setup({ platform: "macos" });
    expect(screen.queryByRole("button", { name: "Fermer" })).toBeNull();
  });

  it("applies the transparent window style", () => {
    const { frame } = setup({ windowStyle: "transparent" });
    expect(frame).toHaveAttribute("data-window-style", "transparent");
  });

  it("defaults to the opaque window style", () => {
    const { frame } = setup();
    expect(frame).toHaveAttribute("data-window-style", "opaque");
  });
});
