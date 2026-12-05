import { describe, expect, it } from "bun:test";
import { TableSaveQueue } from "../src/features/tables/lib/table-save-queue";

describe("table save queue", () => {
  it("serializes snapshots for one table and lets the latest edit persist last", async () => {
    const queue = new TableSaveQueue();
    const saved: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstSave = queue.enqueue("table-1", async () => {
      await firstGate;
      saved.push("older");
    });
    const secondSave = queue.enqueue("table-1", async () => {
      saved.push("newer");
    });

    expect(saved).toEqual([]);
    releaseFirst();
    await Promise.all([firstSave, secondSave]);

    expect(saved).toEqual(["older", "newer"]);
  });

  it("does not block saves for separate tables", async () => {
    const queue = new TableSaveQueue();
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const saved: string[] = [];

    const firstSave = queue.enqueue("table-1", async () => {
      await firstGate;
      saved.push("table-1");
    });
    await queue.enqueue("table-2", async () => {
      saved.push("table-2");
    });

    expect(saved).toEqual(["table-2"]);
    releaseFirst();
    await firstSave;
    expect(saved).toEqual(["table-2", "table-1"]);
  });
});
