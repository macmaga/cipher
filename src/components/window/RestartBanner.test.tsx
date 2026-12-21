import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RestartBanner } from "./RestartBanner";

it("RestartBanner shows the restart message and calls onRestart", async () => {
  const onRestart = vi.fn();
  const onDismiss = vi.fn();
  render(<RestartBanner onRestart={onRestart} onDismiss={onDismiss} />);
  expect(screen.getByRole("status")).toHaveTextContent("Redémarrer pour appliquer");
  await userEvent.click(screen.getByRole("button", { name: "Redémarrer" }));
  expect(onRestart).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Plus tard" }));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
