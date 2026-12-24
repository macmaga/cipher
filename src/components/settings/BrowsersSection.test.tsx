import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient } from "../../lib/demoClient";
import { BrowsersSection } from "./BrowsersSection";
import { settingsSections } from "./sections";

async function setup(linked = false) {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("password-1");
  if (linked) {
    await client.setBrowserFill(true);
    const request = await client.browserRequest();
    await client.answerBrowserRequest(request!.key, true);
  }
  render(
    <ClientProvider client={client}>
      <BrowsersSection />
    </ClientProvider>,
  );
  return { client, user: userEvent.setup() };
}

const option = () => screen.findByRole("switch", { name: "Remplir dans le navigateur" });

describe("BrowsersSection", () => {
  it("browser_fill_is_off_by_default", async () => {
    await setup();
    expect(await option()).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("heading", { name: /^Installer dans/ })).toBeNull();
  });

  it("turning_on_shows_how_to_install", async () => {
    const { client, user } = await setup();
    const open = vi.spyOn(client, "openExtensionFolder");
    await user.click(await option());
    await waitFor(async () => expect(await option()).toHaveAttribute("aria-checked", "true"));
    expect(
      screen.getByRole("heading", {
        name: "Installer dans Chrome, Edge, Brave, Opera ou Opera GX",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Aucun navigateur relié.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ouvrir le dossier de l’extension" }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("firefox_has_its_own_steps_and_opens_the_page_of_cipher", async () => {
    const { client, user } = await setup();
    const open = vi.spyOn(client, "openSourcePage");
    await user.click(await option());
    const title = await screen.findByRole("heading", { name: "Installer dans Firefox" });
    const card = within(title.closest("section")!);
    expect(card.getByText(/\.xpi/)).toBeInTheDocument();
    await user.click(card.getByRole("button", { name: "Ouvrir la page de Cipher" }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("a_refused_change_says_so_and_stays_as_it_was", async () => {
    const { client, user } = await setup();
    vi.spyOn(client, "setBrowserFill").mockRejectedValueOnce({
      code: "browser_fill_failed",
      message: "Impossible de modifier le remplissage dans le navigateur",
    });
    await user.click(await option());
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de modifier");
    expect(await option()).toHaveAttribute("aria-checked", "false");
  });

  it("a_failed_change_shows_what_is_really_on", async () => {
    const { client, user } = await setup(true);
    await waitFor(async () => expect(await option()).toHaveAttribute("aria-checked", "true"));
    const off = client.setBrowserFill;
    vi.spyOn(client, "setBrowserFill").mockImplementationOnce(async (enabled) => {
      await off(enabled);
      throw Object.assign(new Error("Impossible de modifier"), { code: "browser_fill_failed" });
    });
    await user.click(await option());
    expect(await screen.findByRole("alert")).toHaveTextContent("Impossible de modifier");
    await waitFor(async () => expect(await option()).toHaveAttribute("aria-checked", "false"));
  });

  it("linked_browsers_can_be_removed_after_confirmation", async () => {
    const { client, user } = await setup(true);
    const list = await screen.findByRole("list", { name: "Navigateurs reliés" });
    expect(within(list).getByText("Chrome")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retirer Chrome" }));
    const dialog = await screen.findByRole("dialog", { name: "Retirer Chrome ?" });
    expect((await client.browserStatus()).browsers).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "Retirer" }));
    expect(await screen.findByText("Aucun navigateur relié.")).toBeInTheDocument();
    expect((await client.browserStatus()).browsers).toEqual([]);
  });

  it("a_browser_linked_meanwhile_appears", async () => {
    const { client, user } = await setup();
    await user.click(await option());
    await screen.findByText("Aucun navigateur relié.");
    const request = await client.browserRequest();
    await client.answerBrowserRequest(request!.key, true);
    expect(await screen.findByText("Chrome")).toBeInTheDocument();
  });
});

it("section_is_absent_outside_windows", () => {
  const ids = (platform: "windows" | "macos" | "linux") =>
    settingsSections(platform).map((s) => s.id);
  expect(ids("windows")).toContain("browsers");
  expect(ids("macos")).not.toContain("browsers");
  expect(ids("linux")).not.toContain("browsers");
});
