import { useEffect, type ReactNode } from "react";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ClientProvider } from "../../lib/ClientContext";
import { createDemoClient, seedDemoEntries } from "../../lib/demoClient";
import type { ApiClient } from "../../lib/client";
import { VaultProvider, useVault } from "../../store/VaultStore";
import { Sidebar } from "./Sidebar";
import { ItemList } from "./ItemList";

function Loader({ children }: { children: ReactNode }) {
  const { refreshEntries } = useVault();
  useEffect(() => {
    void refreshEntries();
  }, [refreshEntries]);
  return <>{children}</>;
}

async function seededClient(seed = true): Promise<ApiClient> {
  const client = createDemoClient({ delayMs: 0 });
  await client.createVault("password-1");
  if (seed) await seedDemoEntries(client);
  return client;
}

function renderWith(client: ApiClient, ui: ReactNode) {
  return render(
    <ClientProvider client={client}>
      <VaultProvider>
        <Loader>{ui}</Loader>
      </VaultProvider>
    </ClientProvider>,
  );
}

const rows = () => within(screen.getByRole("listbox")).getAllByRole("option");
const queryRows = () => (screen.queryByRole("listbox") ? rows() : []);
const findRows = async () => {
  await screen.findByRole("listbox");
  return rows();
};
const titles = () => rows().map((o) => o.getAttribute("data-title"));

describe("Sidebar", () => {
  it("sidebar_shows_counts_and_tags", async () => {
    renderWith(await seededClient(), <Sidebar onOpenSettings={() => {}} />);
    const all = await screen.findByRole("button", { name: /Tous les éléments/ });
    // The entries load after the first render.
    await waitFor(() => expect(all).toHaveTextContent("8"));
    expect(screen.getByRole("button", { name: /Favoris/ })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: /Identifiants/ })).toHaveTextContent("6");
    expect(screen.getByRole("button", { name: /Notes sécurisées/ })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: /Corbeille/ })).toHaveTextContent("0");
    expect(screen.getByRole("button", { name: /finance/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /maison/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Verrouiller" })).toBeInTheDocument();
  });

  it("sidebar_click_sets_filter", async () => {
    const user = userEvent.setup();
    renderWith(
      await seededClient(),
      <>
        <Sidebar onOpenSettings={() => {}} />
        <ItemList onCreate={() => {}} />
      </>,
    );
    await screen.findByRole("button", { name: /Tous les éléments/ });
    expect(screen.getByRole("button", { name: /Tous les éléments/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    await user.click(screen.getByRole("button", { name: /Favoris/ }));
    expect(screen.getByRole("button", { name: /Favoris/ })).toHaveAttribute("aria-current", "true");
    expect(rows()).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: /maison/ }));
    expect(rows()).toHaveLength(2);
    expect(titles()).toEqual(["Portail (exemple)", "Wi-Fi invités (exemple)"]);
  });
});

describe("ItemList", () => {
  const list = () => <ItemList onCreate={() => {}} />;

  it("list_filters_by_search", async () => {
    const user = userEvent.setup();
    renderWith(await seededClient(), list());
    await findRows();
    await user.type(screen.getByRole("searchbox", { name: "Rechercher" }), "banque");
    expect(titles()).toEqual(["Banque (exemple)"]);
  });

  it("search_without_match_shows_no_results", async () => {
    const user = userEvent.setup();
    renderWith(await seededClient(), list());
    await findRows();
    await user.type(screen.getByRole("searchbox", { name: "Rechercher" }), "zzzzzz");
    expect(screen.getByText("Aucun résultat")).toBeInTheDocument();
    expect(queryRows()).toHaveLength(0);
  });

  it("empty_vault_shows_empty_state", async () => {
    renderWith(await seededClient(false), list());
    expect(await screen.findByText("Aucun élément")).toBeInTheDocument();
  });

  it("empty_trash_shows_trash_message", async () => {
    const user = userEvent.setup();
    renderWith(
      await seededClient(),
      <>
        <Sidebar onOpenSettings={() => {}} />
        {list()}
      </>,
    );
    await findRows();
    await user.click(screen.getByRole("button", { name: /Corbeille/ }));
    expect(screen.getByText("La corbeille est vide")).toBeInTheDocument();
  });

  it("create_button_calls_on_create", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    renderWith(await seededClient(), <ItemList onCreate={onCreate} />);
    await user.click(screen.getByRole("button", { name: "Nouvel élément" }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("arrow_keys_move_selection", async () => {
    const user = userEvent.setup();
    renderWith(await seededClient(), list());
    await findRows();
    const box = screen.getByRole("listbox");
    box.focus();
    await user.keyboard("{ArrowDown}");
    const first = titles()[0];
    expect(rows()[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    expect(rows()[1]).toHaveAttribute("aria-selected", "true");
    expect(rows()[0]).toHaveAttribute("aria-selected", "false");
    await user.keyboard("{ArrowUp}");
    expect(rows()[0]).toHaveAttribute("aria-selected", "true");
    expect(titles()[0]).toBe(first);
  });

  it("click_selects_entry", async () => {
    const user = userEvent.setup();
    renderWith(await seededClient(), list());
    const opts = await findRows();
    await user.click(opts[2]);
    expect(rows()[2]).toHaveAttribute("aria-selected", "true");
  });

  it("long_title_is_truncated", async () => {
    const client = await seededClient(false);
    const long = "Un titre extrêmement long ".repeat(8).trim();
    await client.createEntry({
      title: long,
      favorite: false,
      tags: [],
      folder: null,
      fields: { type: "login", url: "", username: "u", password: "p", notes: "" },
    });
    renderWith(client, list());
    const option = (await findRows())[0];
    const title = within(option).getByText(long);
    expect(title).toHaveAttribute("title", long);
    expect(title.className).toMatch(/truncate/);
  });

  it("sort_toggle_reorders", async () => {
    const user = userEvent.setup();
    let t = 1000;
    const client = createDemoClient({ delayMs: 0, now: () => (t += 1000) });
    await client.createVault("password-1");
    for (const title of ["Alpha", "Zeta", "Milieu"]) {
      await client.createEntry({
        title,
        favorite: false,
        tags: [],
        folder: null,
        fields: { type: "login", url: "", username: "u", password: "p", notes: "" },
      });
    }
    renderWith(client, list());
    await findRows();
    expect(titles()).toEqual(["Alpha", "Milieu", "Zeta"]);
    await user.selectOptions(screen.getByRole("combobox", { name: "Trier par" }), "updated");
    expect(titles()).toEqual(["Milieu", "Zeta", "Alpha"]);
  });
});

describe("ItemList selection follows visibility", () => {
  it("hidden_selection_moves_to_first_visible", async () => {
    const user = userEvent.setup();
    renderWith(
      await seededClient(),
      <>
        <Sidebar onOpenSettings={() => {}} />
        <ItemList onCreate={() => {}} />
      </>,
    );
    const all = await findRows();
    const boutique = all.find((o) => o.getAttribute("data-title") === "Achats en ligne (exemple)");
    if (!boutique) throw new Error("seed missing");
    await user.click(boutique);
    expect(rows().find((o) => o.getAttribute("aria-selected") === "true")).toBe(boutique);
    await user.click(screen.getByRole("button", { name: /Favoris/ }));
    const first = rows()[0];
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-activedescendant", first.id);
  });

  it("no_match_clears_selection", async () => {
    const user = userEvent.setup();
    renderWith(await seededClient(), <ItemList onCreate={() => {}} />);
    await user.click((await findRows())[0]);
    await user.type(screen.getByRole("searchbox", { name: "Rechercher" }), "zzzzzz");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: "Rechercher" }));
    expect(rows().filter((o) => o.getAttribute("aria-selected") === "true")).toHaveLength(0);
  });

  it("home_and_end_jump_to_bounds", async () => {
    const user = userEvent.setup();
    renderWith(await seededClient(), <ItemList onCreate={() => {}} />);
    await findRows();
    screen.getByRole("listbox").focus();
    await user.keyboard("{End}");
    expect(rows()[rows().length - 1]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(rows()[0]).toHaveAttribute("aria-selected", "true");
  });
});

describe("ItemList with thousands of entries", () => {
  it("draws_only_the_rows_near_the_visible_ones", async () => {
    const user = userEvent.setup();
    const client = await seededClient(false);
    const summary = await client.createEntry({
      title: "modèle",
      favorite: false,
      tags: [],
      folder: null,
      fields: { type: "secure_note", text: "" },
    });
    const many = Array.from({ length: 5000 }, (_, i) => ({
      ...summary,
      id: `e${i}`,
      title: `Site ${String(i).padStart(4, "0")}`,
      url: null,
      username: null,
    }));
    vi.spyOn(client, "listEntries").mockResolvedValue(many);
    renderWith(client, <ItemList onCreate={() => {}} />);
    expect((await findRows()).length).toBeLessThan(60);
    expect(rows()[0]).toHaveAttribute("aria-setsize", "5000");

    // The keyboard still reaches the end, and the selected row is really there.
    screen.getByRole("listbox").focus();
    await user.keyboard("{End}");
    const last = screen.getByRole("option", { name: "Site 4999" });
    expect(last).toHaveAttribute("aria-selected", "true");
    expect(last).toHaveAttribute("aria-posinset", "5000");
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-activedescendant", last.id);
    expect(rows().length).toBeLessThan(60);
    await user.keyboard("{Home}");
    expect(titles()[0]).toBe("Site 0000");
  });
});

describe("Sidebar lock", () => {
  it("lock_failure_is_handled_and_still_clears_the_ui", async () => {
    const user = userEvent.setup();
    const client = await seededClient();
    // Plain object on purpose: mirrors the serialized Tauri error shape.
    vi.spyOn(client, "lockVault").mockRejectedValue({ code: "save_failed", message: "x" });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      renderWith(client, <Sidebar onOpenSettings={() => {}} />);
      await screen.findByRole("button", { name: /finance/ });
      await user.click(screen.getByRole("button", { name: "Verrouiller" }));
      await vi.waitFor(() => expect(logged).toHaveBeenCalled());
      await new Promise((r) => setTimeout(r, 10));
      expect(unhandled).toEqual([]);
      // The store still dropped the entries (lock() clears state in a finally).
      expect(screen.queryByRole("button", { name: /finance/ })).toBeNull();
    } finally {
      process.off("unhandledRejection", onUnhandled);
      logged.mockRestore();
    }
  });
});
