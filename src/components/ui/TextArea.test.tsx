import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TextArea } from "./TextArea";

describe("TextArea", () => {
  it("textarea_links_label_and_error", async () => {
    const { rerender } = render(<TextArea label="Notes" />);
    const area = screen.getByLabelText("Notes");
    expect(area.tagName).toBe("TEXTAREA");
    await userEvent.type(area, "bonjour");
    expect(area).toHaveValue("bonjour");
    expect(area).not.toHaveAttribute("aria-invalid", "true");
    rerender(<TextArea label="Notes" error="Trop long" />);
    expect(screen.getByLabelText("Notes")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Notes")).toHaveAccessibleDescription("Trop long");
  });
});
