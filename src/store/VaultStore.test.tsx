import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { EntryInput } from "../lib/api";
import { ClientProvider } from "../lib/ClientContext";
import { createDemoClient } from "../lib/demoClient";
import { VaultProvider, useVault } from "./VaultStore";

const input: EntryInput = {
  title: "Alpha",
  favorite: false,
  tags: [],
  folder: null,
  fields: { type: "login", url: "", username: "", password: "x", notes: "" },
};

function Probe() {
  const v = useVault();
  return (
    <div>
      <p data-testid="status">{v.status ?? "unknown"}</p>
      <p data-testid="titles">{v.entries.map((e) => e.title).join(",")}</p>
      <p data-testid="sel">{v.selectedId ?? "none"}</p>
      <p data-testid="query">{v.query}</p>
      <button onClick={() => void v.refreshStatus()}>status</button>
      <button onClick={() => void v.refreshEntries()}>entries</button>
      <button onClick={() => v.select(v.entries[0]?.id ?? null)}>select</button>
      <button onClick={() => v.setQuery("abc")}>query</button>
    </div>
  );
}

function setup() {
  const client = createDemoClient({ delayMs: 0 });
  render(
    <ClientProvider client={client}>
      <VaultProvider>
        <Probe />
      </VaultProvider>
    </ClientProvider>,
  );
  return client;
}

describe("VaultStore", () => {
  it("refresh_entries_after_unlock", async () => {
    const user = userEvent.setup();
    const client = setup();
    await client.createVault("password-1");
    await client.createEntry(input);
    await user.click(screen.getByText("status"));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unlocked"));
    await user.click(screen.getByText("entries"));
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Alpha"));
  });

  it("locked_event_clears_state", async () => {
    const user = userEvent.setup();
    const client = setup();
    await client.createVault("password-1");
    await client.createEntry(input);
    await user.click(screen.getByText("entries"));
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Alpha"));
    await user.click(screen.getByText("select"));
    await user.click(screen.getByText("query"));
    expect(screen.getByTestId("query")).toHaveTextContent("abc");
    await act(async () => {
      await client.lockVault();
    });
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("locked"));
    expect(screen.getByTestId("titles")).toHaveTextContent("");
    expect(screen.getByTestId("sel")).toHaveTextContent("none");
    expect(screen.getByTestId("query")).toHaveTextContent("");
  });
});
