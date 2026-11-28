import type { LedgerRepository } from "../domain/ledger";
import type { Employer, Transaction } from "../domain/types";

/** In-memory repo: used by tests and isolated Practice mode. */
export class MemoryRepository implements LedgerRepository {
  private txs: Transaction[] = [];
  private emps: Employer[] = [];
  async listTransactions() { return [...this.txs]; }
  async addTransactions(txs: Transaction[]) {
    if (txs.some((t) => this.txs.some((x) => x.id === t.id))) return "DUPLICATE" as const;
    this.txs.push(...txs);
    return "ADDED" as const;
  }
  async listEmployers() { return [...this.emps]; }
  async saveEmployer(e: Employer) { this.emps = [...this.emps.filter((x) => x.id !== e.id), e]; }
  async clearAll() { this.txs = []; this.emps = []; }
}

/** IndexedDB repo: persists across reloads and works offline. Atomic add via a single readwrite transaction. */
export class IndexedDbRepository implements LedgerRepository {
  private dbp?: Promise<IDBDatabase>;

  async withExclusiveWrite<T>(write: () => Promise<T>): Promise<T> {
    return navigator.locks ? await navigator.locks.request("sakshi-ledger-write", write) : write();
  }
  private db() {
    return (this.dbp ??= new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open("sakshi", 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore("transactions", { keyPath: "id" });
        r.result.createObjectStore("employers", { keyPath: "id" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
  }
  private async all<T>(store: string): Promise<T[]> {
    const d = await this.db();
    return new Promise((res, rej) => {
      const q = d.transaction(store).objectStore(store).getAll();
      q.onsuccess = () => res(q.result as T[]);
      q.onerror = () => rej(q.error);
    });
  }
  listTransactions() { return this.all<Transaction>("transactions"); }
  listEmployers() { return this.all<Employer>("employers"); }
  async addTransactions(txs: Transaction[]) {
    const d = await this.db();
    return new Promise<"ADDED" | "DUPLICATE">((res, rej) => {
      const t = d.transaction("transactions", "readwrite");
      const s = t.objectStore("transactions");
      let dup = false;
      for (const x of txs) {
        const rq = s.add(x);
        rq.onerror = (e) => {
          if (rq.error?.name === "ConstraintError") { dup = true; e.preventDefault(); t.abort(); }
        };
      }
      t.oncomplete = () => res("ADDED");
      t.onabort = () => (dup ? res("DUPLICATE") : rej(t.error));
    });
  }
  async saveEmployer(e: Employer) {
    const d = await this.db();
    return new Promise<void>((res, rej) => {
      const t = d.transaction("employers", "readwrite");
      t.objectStore("employers").put(e);
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
  }
  async clearAll() {
    const d = await this.db();
    return new Promise<void>((res, rej) => {
      const t = d.transaction(["transactions", "employers"], "readwrite");
      t.objectStore("transactions").clear();
      t.objectStore("employers").clear();
      t.oncomplete = () => res();
      t.onerror = () => rej(t.error);
    });
  }
}
