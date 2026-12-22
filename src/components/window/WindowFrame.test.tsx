import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MotionGlobalConfig } from "motion";
import { ClientProvider } from "../../lib/ClientContext";
import type { CloseOutcome } from "../../lib/api";
import type { ApiClient } from "../../lib/client";
import { createDemoClient } from "../../lib/demoClient";
import { WindowControlsProvider } from "../../lib/WindowControlsContext";
import type { WindowControls } from "../../lib/window";
import type { Platform } from "../../lib/platform";
import { WindowFrame } from "./WindowFrame";

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true;
});
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: reduce && query.includes("prefers-reduced-motion"),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

function setup(
  opts: {
    platform?: Platform;
    windowStyle?: "transparent" | "opaque";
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
        <WindowFrame platform={opts.platform ?? "windows"} windowStyle={opts.windowStyle}>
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

  it("close_button_calls_close_main_window", async () => {
    const { clientSpies, frame, user } = setup();
    // Let the open animation finish first: under load its last frame could otherwise land after
    // the close animation and overwrite the faded-out state.
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1));
    // Quitting: the content stays faded out while the process ends.
    await waitFor(() => expect(frame.style.opacity).toBe("0"));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(frame.style.opacity).toBe("0");
  });

  it("restores content when the hidden window is shown again", async () => {
    const { clientSpies, frame, user, emit } = setup({ closeOutcome: "hidden" });
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(frame.style.opacity).toBe("0"));
    emit(true);
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(2));
  });

  it("restores content at once when the window could not be hidden", async () => {
    const { clientSpies, frame, user } = setup({ closeOutcome: "shown" });
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
  });

  it("minimizes the window after the minimize animation", async () => {
    const { spies, user } = setup();
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalledTimes(1));
  });

  it("leaves lock on minimize to Rust (no front lock, no double lock)", async () => {
    const { spies, clientSpies, user } = setup({ lockOnMinimize: true });
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalledTimes(1));
    expect(clientSpies.lockVault).not.toHaveBeenCalled();
    expect(clientSpies.getPreferences).not.toHaveBeenCalled();
  });

  it("restores content when the window is shown again before close resolves", async () => {
    let resolveClose: (o: CloseOutcome) => void = () => {};
    const { clientSpies, frame, user, emit } = setup();
    clientSpies.closeMainWindow.mockImplementationOnce(
      () => new Promise<CloseOutcome>((r) => (resolveClose = r)),
    );
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(frame.style.opacity).toBe("0"));
    // Re-shown from the tray while the command is still answering.
    emit(true);
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
    await act(() => {
      resolveClose("hidden");
      return Promise.resolve();
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(frame.style.opacity).toBe("1");
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(2));
  });

  it("ignores clicks while an exit animation runs", async () => {
    const { clientSpies, user } = setup();
    const close = screen.getByRole("button", { name: "Fermer" });
    await user.click(close);
    await user.click(close);
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1);
  });

  it("restores content when the window regains focus after minimize", async () => {
    const { spies, frame, user, emit } = setup();
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalled());
    await waitFor(() => expect(frame.style.opacity).toBe("0"));
    emit(true);
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
  });

  it("restores content when minimize fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { spies, frame, user } = setup();
    spies.minimize.mockRejectedValueOnce(new Error("boom"));
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalledTimes(2));
  });

  it("recovers when close fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { clientSpies, frame, user } = setup();
    clientSpies.closeMainWindow.mockRejectedValueOnce(new Error("boom"));
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(clientSpies.closeMainWindow).toHaveBeenCalledTimes(2));
  });

  it("restores content when the document becomes visible after minimize", async () => {
    const { spies, frame, user } = setup();
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalled());
    await waitFor(() => expect(frame.style.opacity).toBe("0"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(frame.style.opacity).toBe("1"));
  });

  it("marks the frame inactive when the window loses focus", async () => {
    const { emit } = setup();
    expect(screen.getByRole("group")).not.toHaveAttribute("data-inactive");
    emit(false);
    await waitFor(() => expect(screen.getByRole("group")).toHaveAttribute("data-inactive"));
    emit(true);
    await waitFor(() => expect(screen.getByRole("group")).not.toHaveAttribute("data-inactive"));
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

  it("uses a fade only when reduced motion is requested", () => {
    mockReducedMotion(true);
    const { frame } = setup();
    expect(frame).toHaveAttribute("data-motion", "reduced");
  });

  it("uses full motion by default", () => {
    mockReducedMotion(false);
    const { frame } = setup();
    expect(frame).toHaveAttribute("data-motion", "full");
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
