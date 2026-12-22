import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WindowControlsProvider } from "../../lib/WindowControlsContext";
import type { WindowButtonsLook } from "../../lib/api";
import type { WindowControls } from "../../lib/window";
import { WindowButtons } from "./WindowButtons";

interface Options {
  look?: WindowButtonsLook;
  inactive?: boolean;
  fullscreen?: boolean;
  maximized?: boolean;
}

function setup(opts: Options = {}) {
  let emitResize = () => {};
  const spies = {
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    isMaximized: vi.fn().mockResolvedValue(opts.maximized ?? false),
    isFullscreen: vi.fn().mockResolvedValue(opts.fullscreen ?? false),
    setFullscreen: vi.fn().mockResolvedValue(undefined),
    show: vi.fn().mockResolvedValue(undefined),
    onFocusChanged: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockImplementation((cb: () => void) => {
      emitResize = cb;
      return Promise.resolve(() => {});
    }),
  };
  const controls: WindowControls = spies;
  const onClose = vi.fn();
  const onMinimize = vi.fn();
  render(
    <WindowControlsProvider controls={controls}>
      <WindowButtons
        look={opts.look ?? "windows"}
        inactive={opts.inactive ?? false}
        onClose={onClose}
        onMinimize={onMinimize}
      />
    </WindowControlsProvider>,
  );
  return { spies, onClose, onMinimize, user: userEvent.setup(), resize: () => emitResize() };
}

const button = (name: string) => screen.getByRole("button", { name });

describe("WindowButtons", () => {
  it("shows_minimize_maximize_close_in_the_windows_order", () => {
    setup();
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Réduire",
      "Agrandir",
      "Fermer",
    ]);
    expect(document.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(3);
  });

  it("shows_close_minimize_maximize_in_the_apple_order", () => {
    setup({ look: "apple" });
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Fermer",
      "Réduire",
      "Agrandir",
    ]);
    expect(document.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(3);
  });

  it.each(["windows", "apple"] as const)("%s_calls_close_and_minimize", async (look) => {
    const { user, onClose, onMinimize } = setup({ look });
    await user.click(button("Réduire"));
    expect(onMinimize).toHaveBeenCalledTimes(1);
    await user.click(button("Fermer"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(["windows", "apple"] as const)("%s_toggles_maximize", async (look) => {
    const { user, spies } = setup({ look });
    await user.click(button("Agrandir"));
    expect(spies.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(spies.setFullscreen).not.toHaveBeenCalled();
  });

  it.each(["windows", "apple"] as const)("%s_becomes_restore_and_back", async (look) => {
    const { spies, resize } = setup({ look });
    expect(button("Agrandir")).toBeInTheDocument();
    // Maximized by a double-click on the bar or Win+Up: the button follows.
    spies.isMaximized.mockResolvedValue(true);
    act(resize);
    expect(await screen.findByRole("button", { name: "Restaurer" })).toBeInTheDocument();
    spies.isMaximized.mockResolvedValue(false);
    act(resize);
    expect(await screen.findByRole("button", { name: "Agrandir" })).toBeInTheDocument();
  });

  it("starts_as_restore_when_already_maximized", async () => {
    setup({ maximized: true });
    expect(await screen.findByRole("button", { name: "Restaurer" })).toBeInTheDocument();
  });

  it.each([
    [false, true],
    [true, false],
  ])("alt_click_toggles_fullscreen_from_%s", async (fullscreen, expected) => {
    const { user, spies } = setup({ fullscreen });
    await user.keyboard("{Alt>}");
    await user.click(button("Agrandir"));
    await waitFor(() => expect(spies.setFullscreen).toHaveBeenCalledWith(expected));
    expect(spies.toggleMaximize).not.toHaveBeenCalled();
  });

  it("works_with_the_keyboard", async () => {
    const { user, onClose } = setup();
    button("Fermer").focus();
    await user.keyboard("{Enter}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("marks_the_group_inactive", () => {
    setup({ inactive: true });
    expect(screen.getByRole("group")).toHaveAttribute("data-inactive");
  });

  it("logs_a_window_control_failure", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { user, spies } = setup();
    spies.toggleMaximize.mockRejectedValue(new Error("boom"));
    await user.click(button("Agrandir"));
    await waitFor(() => expect(error).toHaveBeenCalled());
    error.mockRestore();
  });
});
