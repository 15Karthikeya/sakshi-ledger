import type { LedgerRepository } from "../domain/ledger";
import type { Employer, Transaction } from "../domain/types";

export function recordsChanged(revision = "sakshi.revision") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("sakshi:records", { detail: revision }));
  try {
    localStorage.setItem(revision, crypto.randomUUID());
  } catch {
    /* IndexedDB may work even when localStorage is restricted. */
  }
}

/** In-memory repo: used by tests and isolated Practice mode. */
export class MemoryRepository implements LedgerRepository {
  private txs: Transaction[] = [];
  private emps: Employer[] = [];
  async listTransactions() {
    return [...this.txs];
  }
  async addTransactions(txs: Transaction[], employer?: Employer) {
    if (txs.some((t) => this.txs.some((x) => x.id === t.id)))
      return "DUPLICATE" as const;
    if (employer && this.emps.some(e => e.id === employer.id)) throw new Error("Employer already exists");
    this.txs.push(...txs);
    if (employer) this.emps.push(employer);
    return "ADDED" as const;
  }
  async listEmployers() {
    return [...this.emps];
  }
  async saveEmployer(e: Employer) {
    this.emps = [...this.emps.filter((x) => x.id !== e.id), e];
  }
  async clearAll() {
    this.txs = [];
    this.emps = [];
  }
  async updateEmployer(id: string, update: (current: Employer) => Employer) {
    const current = this.emps.find((e) => e.id === id);
    if (!current) throw new Error("Employer not found");
    const next = update(current);
    this.emps = this.emps.map((e) => (e.id === id ? next : e));
  }
}

/** IndexedDB repo: persists across reloads and works offline. Atomic add via a single readwrite transaction. */
export class IndexedDbRepository implements LedgerRepository {
  private dbp?: Promise<IDBDatabase>;

  constructor(private name = "sakshi") {}

  get revision() {
    return `${this.name}.revision`;
  }

  async withExclusiveWrite<T>(write: () => Promise<T>): Promise<T> {
    const locks = globalThis.navigator?.locks;
    return locks ? await locks.request(`${this.name}-ledger-write`, write) : write();
  }
  private db() {
    return (this.dbp ??= new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open(this.name, 1);
      let failed = false;
      const fail = (error: unknown) => {
        failed = true;
        this.dbp = undefined;
        rej(error);
      };
      r.onblocked = () =>
        fail(new Error("Close other Sakshi tabs and retry storage."));
      r.onupgradeneeded = () => {
        r.result.createObjectStore("transactions", { keyPath: "id" });
        r.result.createObjectStore("employers", { keyPath: "id" });
      };
      r.onsuccess = () => {
        if (failed) {
          r.result.close();
          return;
        }
        r.result.onversionchange = () => {
          r.result.close();
          this.dbp = undefined;
        };
        res(r.result);
      };
      r.onerror = () => fail(r.error);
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
  listTransactions() {
    return this.all<Transaction>("transactions");
  }
  listEmployers() {
    return this.all<Employer>("employers");
  }
  async addTransactions(txs: Transaction[], employer?: Employer) {
    const d = await this.db();
    return new Promise<"ADDED" | "DUPLICATE">((res, rej) => {
      const t = d.transaction(employer ? ["transactions", "employers"] : ["transactions"], "readwrite");
      const s = t.objectStore("transactions");
      // Employer and financial records commit or abort together.
      if (employer) t.objectStore("employers").add(employer);
      let dup = false;
      for (const x of txs) {
        const rq = s.add(x);
        rq.onerror = (e) => {
          if (rq.error?.name === "ConstraintError") {
            dup = true;
            e.preventDefault();
            t.abort();
          }
        };
      }
      t.oncomplete = () => {
        recordsChanged(this.revision);
        res("ADDED");
      };
      t.onabort = () => (dup ? res("DUPLICATE") : rej(t.error));
    });
  }
  async saveEmployer(e: Employer) {
    const d = await this.db();
    return new Promise<void>((res, rej) => {
      const t = d.transaction("employers", "readwrite");
      t.objectStore("employers").put(e);
      t.oncomplete = () => {
        recordsChanged(this.revision);
        res();
      };
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
  async updateEmployer(id: string, update: (current: Employer) => Employer) {
    const db = await this.db();
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction("employers", "readwrite");
      const store = tx.objectStore("employers");
      let error: unknown;
      const read = store.get(id);
      read.onsuccess = () => {
        try {
          if (!read.result) throw new Error("Employer not found");
          store.put(update(read.result));
        } catch (e) {
          error = e;
          tx.abort();
        }
      };
      tx.oncomplete = () => {
        recordsChanged(this.revision);
        resolve();
      };
      tx.onabort = tx.onerror = () => reject(error ?? tx.error);
    });
  }
  async clearAll() {
    return this.withExclusiveWrite(() => this.clearUnderLock());
  }
  private async clearUnderLock() {
    const d = await this.db();
    return new Promise<void>((res, rej) => {
      const t = d.transaction(["transactions", "employers"], "readwrite");
      t.objectStore("transactions").clear();
      t.objectStore("employers").clear();
      t.oncomplete = () => {
        recordsChanged(this.revision);
        res();
      };
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  }
}
