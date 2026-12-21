import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { EntryInput, EntrySummary, VaultStatus } from "../lib/api";
import type { ApiClient } from "../lib/client";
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
      <p data-testid="sort">{v.sort}</p>
      <button onClick={() => void v.lock().catch(() => {})}>lockbtn</button>
      <button onClick={() => v.setSort("updated")}>sortbtn</button>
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

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function setupWith(client: ApiClient) {
  render(
    <ClientProvider client={client}>
      <VaultProvider>
        <Probe />
      </VaultProvider>
    </ClientProvider>,
  );
}

describe("VaultStore races", () => {
  it("stale_refresh_after_lock_is_ignored", async () => {
    const user = userEvent.setup();
    const base = createDemoClient({ delayMs: 0 });
    await base.createVault("password-1");
    await base.createEntry(input);
    const stale = (await base.listEntries())[0];
    const entriesD = deferred<EntrySummary[]>();
    const statusD = deferred<VaultStatus>();
    const client: ApiClient = {
      ...base,
      listEntries: () => entriesD.promise,
      vaultStatus: () => statusD.promise,
    };
    setupWith(client);
    await user.click(screen.getByText("entries"));
    await user.click(screen.getByText("status"));
    await act(async () => {
      await client.lockVault();
    });
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("locked"));
    await act(async () => {
      entriesD.resolve([stale]);
      statusD.resolve("unlocked");
      await Promise.resolve();
    });
    expect(screen.getByTestId("titles")).toHaveTextContent("");
    expect(screen.getByTestId("status")).toHaveTextContent("locked");
  });

  it("lock_clears_state_even_if_client_rejects", async () => {
    const user = userEvent.setup();
    const base = createDemoClient({ delayMs: 0 });
    await base.createVault("password-1");
    await base.createEntry(input);
    const client: ApiClient = {
      ...base,
      lockVault: () => Promise.reject(new Error("save failed")),
    };
    setupWith(client);
    await user.click(screen.getByText("entries"));
    await waitFor(() => expect(screen.getByTestId("titles")).toHaveTextContent("Alpha"));
    await user.click(screen.getByText("lockbtn"));
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("locked"));
    expect(screen.getByTestId("titles")).toHaveTextContent("");
  });

  it("listener_rejection_does_not_crash", async () => {
    const base = createDemoClient({ delayMs: 0 });
    setupWith({ ...base, onVaultLocked: () => Promise.reject(new Error("no events")) });
    await new Promise((r) => setTimeout(r, 20));
  });

  it("sort_is_kept_after_lock", async () => {
    const user = userEvent.setup();
    const client = createDemoClient({ delayMs: 0 });
    await client.createVault("password-1");
    setupWith(client);
    await user.click(screen.getByText("sortbtn"));
    expect(screen.getByTestId("sort")).toHaveTextContent("updated");
    await act(async () => {
      await client.lockVault();
    });
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("locked"));
    expect(screen.getByTestId("sort")).toHaveTextContent("updated");
  });
});
