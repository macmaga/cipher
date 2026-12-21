import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ShortcutsSection } from "./ShortcutsSection";

describe("ShortcutsSection", () => {
  it("shortcuts_section_lists_all", () => {
    const { unmount } = render(<ShortcutsSection platform="windows" />);
    const list = screen.getByRole("list", { name: "Raccourcis clavier" });
    const rows = within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(rows).toEqual([
      "Nouvel élémentCtrl+N",
      "RechercherCtrl+F",
      "Verrouiller le coffreCtrl+L",
      "Copier le mot de passe de l’élément sélectionnéCtrl+C",
      "Copier le nom d’utilisateurCtrl+B",
      "Ouvrir le générateurCtrl+G",
      "Ouvrir les réglagesCtrl+,",
      "Mettre à la corbeilleSuppr",
      "Fermer la feuille ou le panneauÉchap",
      "Parcourir la liste↑ ↓",
    ]);
    // The keys are marked up as keyboard input.
    expect(list.querySelectorAll("kbd")).toHaveLength(10);
    unmount();

    render(<ShortcutsSection platform="macos" />);
    expect(screen.getByText("⌘N")).toBeInTheDocument();
    expect(screen.getByText("⌘⌫")).toBeInTheDocument();
  });
});
