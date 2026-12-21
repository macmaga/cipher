import { startActivityReporter } from "./activity";

let t = 0;
const now = () => t;

beforeEach(() => {
  t = 1_000_000;
});

it("reports at most once per 30 s", () => {
  const report = vi.fn().mockResolvedValue(undefined);
  const stop = startActivityReporter(report, now);
  window.dispatchEvent(new Event("pointerdown"));
  expect(report).toHaveBeenCalledTimes(1);
  t += 10_000;
  window.dispatchEvent(new Event("keydown"));
  expect(report).toHaveBeenCalledTimes(1);
  t += 21_000;
  window.dispatchEvent(new Event("wheel"));
  expect(report).toHaveBeenCalledTimes(2);
  stop();
});

it("stops reporting after the stop function is called", () => {
  const report = vi.fn().mockResolvedValue(undefined);
  const stop = startActivityReporter(report, now);
  stop();
  t += 100_000;
  window.dispatchEvent(new Event("pointerdown"));
  expect(report).not.toHaveBeenCalled();
});

it("swallows report rejections", async () => {
  const report = vi.fn().mockRejectedValue(new Error("locked"));
  const stop = startActivityReporter(report, now);
  expect(() => window.dispatchEvent(new Event("keydown"))).not.toThrow();
  await Promise.resolve();
  expect(report).toHaveBeenCalledTimes(1);
  stop();
});

it("swallows synchronous throws from report", () => {
  const report = vi.fn(() => {
    throw new Error("sync");
  });
  const stop = startActivityReporter(report, now);
  expect(() => window.dispatchEvent(new Event("keydown"))).not.toThrow();
  stop();
});
