import { useEffect, type ReactNode } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient, seedDemoEntries } from "../lib/demoClient";
import { VaultProvider, useVault } from "../store/VaultStore";
import { Main } from "./Main";

function Loader({ children }: { children: ReactNode }) {
  const { refreshStatus, refreshEntries } = useVault();
  useEffect(() => {
    void refreshStatus().then(refreshEntries);
  }, [refreshStatus, refreshEntries]);
  return <>{children}</>;
}

describe("Main", () => {
  it("edit_from_detail_saves_refreshes_and_keeps_selection", async () => {
    const user = userEvent.setup();
    const client = createDemoClient({ delayMs: 0 });
    await client.createVault("password-1");
    await seedDemoEntries(client);
    render(
      <ClientProvider client={client}>
        <VaultProvider>
          <Loader>
            <Main />
          </Loader>
        </VaultProvider>
      </ClientProvider>,
    );

    expect(screen.getByRole("navigation", { name: "Navigation du coffre" })).toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Exemple — Boutique/ }));
    await user.click(await screen.findByRole("button", { name: "Modifier" }));
    const dialog = await screen.findByRole("dialog", { name: "Modifier l’élément" });
    const title = within(dialog).getByLabelText("Titre");
    await user.clear(title);
    await user.type(title, "Boutique renommée");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const option = await screen.findByRole("option", { name: /Boutique renommée/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("heading", { name: "Boutique renommée" })).toBeInTheDocument();
  });
});
