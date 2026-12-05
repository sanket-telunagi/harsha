import { describe, expect, it } from "bun:test";
import { createDebouncedTask } from "../src/features/tables/lib/debounced-task";

describe("debounced task", () => {
  it("coalesces repeated updates into a single task", async () => {
    let runs = 0;
    const task = createDebouncedTask(() => {
      runs += 1;
    }, 15);
    for (let index = 0; index < 100; index += 1) task.schedule();
    expect(runs).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(runs).toBe(1);
    task.cancel();
  });

  it("flushes pending work immediately and cancels its timer", () => {
    let runs = 0;
    const task = createDebouncedTask(() => {
      runs += 1;
    }, 10_000);

    task.schedule();
    task.flush();
    task.flush();

    expect(runs).toBe(1);
  });
});
