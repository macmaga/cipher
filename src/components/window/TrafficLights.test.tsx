import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WindowControlsProvider } from "../../lib/WindowControlsContext";
import type { WindowControls } from "../../lib/window";
import { TrafficLights } from "./TrafficLights";

function setup(opts: { inactive?: boolean; fullscreen?: boolean } = {}) {
  const spies = {
    close: vi.fn().mockResolvedValue(undefined),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    isFullscreen: vi.fn().mockResolvedValue(opts.fullscreen ?? false),
    setFullscreen: vi.fn().mockResolvedValue(undefined),
    show: vi.fn().mockResolvedValue(undefined),
    onFocusChanged: vi.fn().mockResolvedValue(() => {}),
  };
  const controls: WindowControls = spies;
  const onClose = vi.fn();
  const onMinimize = vi.fn();
  render(
    <WindowControlsProvider controls={controls}>
      <TrafficLights inactive={opts.inactive ?? false} onClose={onClose} onMinimize={onMinimize} />
    </WindowControlsProvider>,
  );
  return { spies, onClose, onMinimize, user: userEvent.setup() };
}

describe("TrafficLights", () => {
  it("renders three buttons labelled Fermer, Réduire, Agrandir", () => {
    setup();
    expect(screen.getByRole("button", { name: "Fermer" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Réduire" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Agrandir" })).toBeInTheDocument();
  });

  it("calls onClose when the red light is clicked", async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole("button", { name: "Fermer" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onMinimize when the yellow light is clicked", async () => {
    const { user, onMinimize } = setup();
    await user.click(screen.getByRole("button", { name: "Réduire" }));
    expect(onMinimize).toHaveBeenCalledTimes(1);
  });

  it("toggles maximize when the green light is clicked", async () => {
    const { user, spies } = setup();
    await user.click(screen.getByRole("button", { name: "Agrandir" }));
    expect(spies.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(spies.setFullscreen).not.toHaveBeenCalled();
  });

  it("Alt+click enters fullscreen when not fullscreen", async () => {
    const { user, spies } = setup();
    await user.keyboard("{Alt>}");
    await user.click(screen.getByRole("button", { name: "Agrandir" }));
    await waitFor(() => expect(spies.setFullscreen).toHaveBeenCalledWith(true));
    expect(spies.toggleMaximize).not.toHaveBeenCalled();
  });

  it("Alt+click toggles fullscreen off when already fullscreen", async () => {
    const { user, spies } = setup({ fullscreen: true });
    await user.keyboard("{Alt>}");
    await user.click(screen.getByRole("button", { name: "Agrandir" }));
    await waitFor(() => expect(spies.setFullscreen).toHaveBeenCalledWith(false));
  });

  it("activates a light with the keyboard", async () => {
    const { user, onClose } = setup();
    screen.getByRole("button", { name: "Fermer" }).focus();
    await user.keyboard("{Enter}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the symbols in the DOM, hidden from assistive tech", () => {
    setup();
    const symbols = document.querySelectorAll('svg[aria-hidden="true"]');
    expect(symbols).toHaveLength(3);
  });

  it("marks the group inactive", () => {
    setup({ inactive: true });
    expect(screen.getByRole("group")).toHaveAttribute("data-inactive");
  });

  it("does not mark the group inactive when active", () => {
    setup({ inactive: false });
    expect(screen.getByRole("group")).not.toHaveAttribute("data-inactive");
  });
});

describe("TrafficLights details", () => {
  it("draws the green symbol as two opposing filled triangles", () => {
    setup();
    const paths = screen.getByRole("button", { name: "Agrandir" }).querySelectorAll("path");
    expect(paths).toHaveLength(2);
    paths.forEach((p) => expect(p.getAttribute("fill")).toBe("rgba(0, 0, 0, 0.5)"));
  });

  it("logs a window control failure instead of leaving a rejection unhandled", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { user, spies } = setup();
    spies.toggleMaximize.mockRejectedValue(new Error("boom"));
    await user.click(screen.getByRole("button", { name: "Agrandir" }));
    await waitFor(() => expect(error).toHaveBeenCalled());
    error.mockRestore();
  });
});
