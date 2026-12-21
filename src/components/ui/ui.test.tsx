import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./Button";
import { Card, CardRow } from "./Card";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmptyState } from "./EmptyState";
import { Sheet } from "./Sheet";
import { TextField } from "./TextField";
import { ToastProvider, useToast } from "./Toast";

describe("Button", () => {
  it("button_variants_render", async () => {
    const onClick = vi.fn();
    render(
      <>
        <Button variant="primary" onClick={onClick}>
          Un
        </Button>
        <Button variant="secondary">Deux</Button>
        <Button variant="danger">Trois</Button>
        <Button variant="plain">Quatre</Button>
      </>,
    );
    for (const name of ["Un", "Deux", "Trois", "Quatre"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole("button", { name: "Un" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("TextField", () => {
  it("textfield_links_label_and_error", () => {
    const { rerender } = render(<TextField label="Nom" />);
    const input = screen.getByLabelText("Nom");
    expect(input).not.toHaveAttribute("aria-invalid", "true");
    rerender(<TextField label="Nom" error="Champ requis" />);
    const invalid = screen.getByLabelText("Nom");
    expect(invalid).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Champ requis")).toBeInTheDocument();
    expect(invalid).toHaveAccessibleDescription("Champ requis");
    expect(screen.getByRole("alert")).toHaveTextContent("Champ requis");
  });
});

describe("Sheet", () => {
  it("sheet_closes_on_escape", async () => {
    const onClose = vi.fn();
    render(
      <Sheet open title="Titre" onClose={onClose}>
        <input aria-label="champ" />
      </Sheet>,
    );
    const dialog = screen.getByRole("dialog", { name: "Titre" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("sheet_traps_focus", async () => {
    render(
      <>
        <button>dehors</button>
        <Sheet open title="Titre" onClose={() => {}}>
          <input aria-label="premier" />
          <input aria-label="dernier" />
        </Sheet>
      </>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    for (let i = 0; i < 6; i++) {
      await userEvent.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    for (let i = 0; i < 6; i++) {
      await userEvent.tab({ shift: true });
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it("sheet_escape_works_after_focus_leaves_panel", async () => {
    const onClose = vi.fn();
    render(
      <>
        <button>dehors</button>
        <Sheet open title="Titre" onClose={onClose}>
          <input aria-label="champ" />
        </Sheet>
      </>,
    );
    act(() => screen.getByRole("button", { name: "dehors" }).focus());
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("sheet_tab_stays_inside_after_focus_leaves_panel", async () => {
    render(
      <>
        <button>dehors</button>
        <Sheet open title="Titre" onClose={() => {}}>
          <input aria-label="champ" />
        </Sheet>
      </>,
    );
    act(() => screen.getByRole("button", { name: "dehors" }).focus());
    await userEvent.tab();
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
  });

  it("sheet_renders_in_body_portal", () => {
    const { container } = render(
      <Sheet open title="Titre" onClose={() => {}}>
        <p>x</p>
      </Sheet>,
    );
    expect(container).not.toContainElement(screen.getByRole("dialog"));
  });

  it("sheet_restores_focus_on_close", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>ouvrir</button>
          <Sheet open={open} title="Titre" onClose={() => setOpen(false)}>
            <input aria-label="champ" />
          </Sheet>
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "ouvrir" });
    await userEvent.click(opener);
    expect(screen.getByLabelText("champ")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(opener).toHaveFocus();
  });

  it("sheet_hidden_when_closed", () => {
    render(
      <Sheet open={false} title="Titre" onClose={() => {}}>
        <p>contenu</p>
      </Sheet>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("contenu")).not.toBeInTheDocument();
  });
});

describe("ConfirmDialog", () => {
  it("confirm_dialog_calls_handlers", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Supprimer ?"
        message="Irréversible"
        confirmLabel="Supprimer"
        danger
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("Irréversible");
    await userEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe("Card", () => {
  it("card_row_shows_label_and_value", () => {
    render(
      <Card>
        <CardRow label="Site">exemple.fr</CardRow>
      </Card>,
    );
    expect(screen.getByText("Site")).toBeInTheDocument();
    expect(screen.getByText("exemple.fr")).toBeInTheDocument();
  });
});

describe("EmptyState", () => {
  it("shows title and hint", () => {
    render(<EmptyState icon={<svg data-testid="i" />} title="Vide" hint="Ajoutez" />);
    expect(screen.getByText("Vide")).toBeInTheDocument();
    expect(screen.getByText("Ajoutez")).toBeInTheDocument();
    expect(screen.getByTestId("i")).toBeInTheDocument();
  });
});

describe("TextField className", () => {
  it("textfield_forwards_class_name_to_input", () => {
    render(<TextField label="Champ" className="extra" />);
    expect(screen.getByLabelText("Champ")).toHaveClass("extra");
  });
});

describe("Toast", () => {
  function ShowButton() {
    const toast = useToast();
    return (
      <button type="button" onClick={() => toast.show("Copié")}>
        Montrer
      </button>
    );
  }

  it("toast_renders_above_open_sheet_in_body_portal", async () => {
    const { container } = render(
      <div data-testid="shell">
        <ToastProvider>
          <Sheet open title="Feuille" onClose={() => {}}>
            <ShowButton />
          </Sheet>
        </ToastProvider>
      </div>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Montrer" }));
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Copié");
    expect(status).toHaveAttribute("aria-live", "polite");
    // Portaled to body, outside the shell and outside the sheet overlay.
    expect(container.contains(status)).toBe(false);
    expect(status.parentElement).toBe(document.body);
    expect(screen.getByRole("dialog").contains(status)).toBe(false);
  });

  it("toast_live_region_is_persistent_and_starts_empty", async () => {
    render(
      <ToastProvider>
        <ShowButton />
      </ToastProvider>,
    );
    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();
    await userEvent.click(screen.getByRole("button", { name: "Montrer" }));
    // Same element: text is filled into the existing region, not a new node.
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent("Copié");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("toast_replaces_message_in_same_region", async () => {
    function Two() {
      const toast = useToast();
      return (
        <>
          <button type="button" onClick={() => toast.show("Un")}>
            Un
          </button>
          <button type="button" onClick={() => toast.show("Deux")}>
            Deux
          </button>
        </>
      );
    }
    render(
      <ToastProvider>
        <Two />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Un" }));
    const region = screen.getByRole("status");
    await userEvent.click(screen.getByRole("button", { name: "Deux" }));
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent("Deux");
  });
});
