import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { IndexedDbRepository } from "../src/storage/repository";
import type { Transaction } from "../src/domain/types";

describe("IndexedDB atomicity", () => {
  it("rolls back all rows when one row in a batch already exists", async () => {
    const repo = new IndexedDbRepository();
    await repo.clearAll();
    const tx: Transaction = {
      id: "work",
      employerId: "e",
      type: "WORK_LOGGED",
      amountPaise: 50000,
      effectiveDate: "2026-11-28",
      createdAt: "2026-11-28T10:00:00Z",
      commandId: "c",
    };
    await repo.addTransactions([tx]);
    expect(await repo.addTransactions([{ ...tx, id: "new" }, tx])).toBe(
      "DUPLICATE",
    );
    expect((await repo.listTransactions()).map((t) => t.id)).toEqual(["work"]);
  });
  it("clears both stores together", async () => {
    const repo = new IndexedDbRepository();
    await repo.saveEmployer({ id: "e", name: "Test", aliases: [] });
    await repo.clearAll();
    expect(await repo.listTransactions()).toEqual([]);
    expect(await repo.listEmployers()).toEqual([]);
  });
});
