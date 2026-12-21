import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { WindowStyleApiProvider } from "./lib/WindowStyleApiContext";
import type { WindowStyleApi } from "./lib/windowStyle";

function fakeApi(setResult: boolean | Error = true) {
  const api = {
    get: vi.fn().mockResolvedValue("opaque"),
    set:
      setResult instanceof Error
        ? vi.fn().mockRejectedValue(setResult)
        : vi.fn().mockResolvedValue(setResult),
    restart: vi.fn().mockResolvedValue(undefined),
  };
  return api satisfies WindowStyleApi;
}

function renderApp(api: WindowStyleApi) {
  render(
    <WindowStyleApiProvider api={api}>
      <App />
    </WindowStyleApiProvider>,
  );
}

const SHORTCUT = "{Control>}{Alt>}{Shift>}w{/Shift}{/Alt}{/Control}";

it("renders the app name", () => {
  render(<App />);
  expect(screen.getByRole("main")).toHaveTextContent("Cipher");
});

it("App shows the restart banner after the shortcut when a restart is required", async () => {
  const api = fakeApi(true);
  renderApp(api);
  await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
  await userEvent.keyboard(SHORTCUT);
  expect(await screen.findByRole("status")).toHaveTextContent("Redémarrer pour appliquer");
  expect(api.set).toHaveBeenCalledWith("transparent");
  await userEvent.click(screen.getByRole("button", { name: "Redémarrer" }));
  expect(api.restart).toHaveBeenCalledTimes(1);
});

it("App hides the banner on « Plus tard »", async () => {
  renderApp(fakeApi(true));
  await userEvent.keyboard(SHORTCUT);
  await userEvent.click(await screen.findByRole("button", { name: "Plus tard" }));
  expect(screen.queryByRole("status")).toBeNull();
});

it("App does not show the banner when no restart is required", async () => {
  const api = fakeApi(false);
  renderApp(api);
  await userEvent.keyboard(SHORTCUT);
  await vi.waitFor(() => expect(api.set).toHaveBeenCalled());
  expect(screen.queryByRole("status")).toBeNull();
});

it("App shows nothing and logs when set fails", async () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  const api = fakeApi(new Error("échec"));
  renderApp(api);
  await userEvent.keyboard(SHORTCUT);
  await vi.waitFor(() => expect(spy).toHaveBeenCalled());
  expect(screen.queryByRole("status")).toBeNull();
  spy.mockRestore();
});

it("hides the restart banner when the style is toggled back", async () => {
  const api = fakeApi(true);
  api.set.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  renderApp(api);
  await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
  await userEvent.keyboard(SHORTCUT);
  expect(await screen.findByRole("status")).toBeInTheDocument();
  await userEvent.keyboard(SHORTCUT);
  await vi.waitFor(() => expect(api.set).toHaveBeenCalledTimes(2));
  expect(api.set).toHaveBeenLastCalledWith("opaque");
  await vi.waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("ignores the shortcut until the current style is known", async () => {
  const api = fakeApi(true);
  api.get.mockReturnValue(new Promise(() => {}));
  renderApp(api);
  await userEvent.keyboard(SHORTCUT);
  expect(api.set).not.toHaveBeenCalled();
});

it("App reflects the window style on the html element", async () => {
  const api = fakeApi();
  api.get.mockResolvedValue("opaque");
  renderApp(api);
  await vi.waitFor(() => expect(document.documentElement.dataset.windowStyle).toBe("opaque"));
});

it("App reflects a transparent window style on the html element", async () => {
  const api = fakeApi();
  api.get.mockResolvedValue("transparent");
  renderApp(api);
  await vi.waitFor(() => expect(document.documentElement.dataset.windowStyle).toBe("transparent"));
});
