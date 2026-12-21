import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MotionGlobalConfig } from "motion";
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

function setup(opts: { platform?: Platform; windowStyle?: "transparent" | "opaque" } = {}) {
  let emitFocus: (focused: boolean) => void = () => {};
  const spies = {
    close: vi.fn().mockResolvedValue(undefined),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    isFullscreen: vi.fn().mockResolvedValue(false),
    setFullscreen: vi.fn().mockResolvedValue(undefined),
    show: vi.fn().mockResolvedValue(undefined),
    onFocusChanged: vi.fn().mockImplementation((cb: (focused: boolean) => void) => {
      emitFocus = cb;
      return Promise.resolve(() => {});
    }),
  };
  const controls: WindowControls = spies;
  const utils = render(
    <WindowControlsProvider controls={controls}>
      <WindowFrame platform={opts.platform ?? "windows"} windowStyle={opts.windowStyle}>
        <main>content</main>
      </WindowFrame>
    </WindowControlsProvider>,
  );
  const frame = utils.container.firstElementChild as HTMLElement;
  const bar = frame.firstElementChild as HTMLElement;
  return {
    spies,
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

  it("closes the window after the close animation", async () => {
    const { spies, user } = setup();
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    await waitFor(() => expect(spies.close).toHaveBeenCalledTimes(1));
  });

  it("minimizes the window after the minimize animation", async () => {
    const { spies, user } = setup();
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalledTimes(1));
  });

  it("ignores clicks while an exit animation runs", async () => {
    const { spies, user } = setup();
    const close = screen.getByRole("button", { name: "Fermer" });
    await user.click(close);
    await user.click(close);
    await waitFor(() => expect(spies.close).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(spies.close).toHaveBeenCalledTimes(1);
  });

  it("restores content when the window regains focus after minimize", async () => {
    const { spies, frame, user, emit } = setup();
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    await waitFor(() => expect(spies.minimize).toHaveBeenCalled());
    await waitFor(() => expect(frame.style.opacity).toBe("0"));
    emit(true);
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

  it("double-click on the empty title bar toggles maximize", async () => {
    const { spies, bar, user } = setup();
    await user.dblClick(bar);
    expect(spies.toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("double-click on a traffic light does not toggle maximize", async () => {
    const { spies, user } = setup();
    await user.dblClick(screen.getByRole("button", { name: "Réduire" }));
    expect(spies.toggleMaximize).not.toHaveBeenCalled();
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

  it("does not render HTML traffic lights on macOS", () => {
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
