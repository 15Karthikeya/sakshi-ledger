import { addDays, isoDate, validDate } from "./dates";
import {
  findDuplicates,
  summarize,
  type DuplicateProbe,
  type LedgerRepository,
  type SummaryFilter,
} from "./ledger";
import type { BalanceSummary, Employer, Transaction } from "./types";

export interface CommitInput {
  commandId: string;
  employerId: string;
  /** Proposed employer; persisted atomically with the authorized entry. */
  newEmployer?: Employer;
  date: string;
  earnedDate?: string;
  receivedDate?: string;
  earnedPaise?: number;
  paidPaise?: number;
  work?: string;
  /** Existing transactions to reverse in the same atomic write ("correct previous record"). */
  reverseIds?: string[];
}

const isPaise = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0;

export class LedgerService {
  constructor(
    private repo: LedgerRepository,
    private now: () => Date = () => new Date(),
    private uuid: () => string = () => crypto.randomUUID(),
  ) {}

  withExclusiveWrite<T>(write: () => Promise<T>): Promise<T> {
    return this.repo.withExclusiveWrite?.(write) ?? write();
  }

  employers() {
    return this.repo.listEmployers();
  }
  transactions() {
    return this.repo.listTransactions();
  }

  async addEmployer(name: string, label?: string): Promise<Employer> {
    if (!name.trim() || name.trim().length > 100)
      throw new Error("Invalid employer name");
    const e: Employer = {
      id: this.uuid(),
      name: name.trim(),
      aliases: [],
      label: label?.trim() || undefined,
    };
    await this.repo.saveEmployer(e);
    return e;
  }

  async updateEmployerDetails(
    id: string,
    label: string,
    aliases: string[],
  ): Promise<void> {
    await this.repo.updateEmployer(id, (employer) => ({
      ...employer,
      label: label.trim().slice(0, 64) || undefined,
      aliases: [
        ...new Set(
          aliases
            .map((alias) => alias.trim())
            .filter((alias) => alias.length > 0 && alias.length <= 64),
        ),
      ].slice(0, 20),
    }));
  }

  async summary(f: SummaryFilter = {}): Promise<BalanceSummary> {
    return summarize(await this.repo.listTransactions(), f);
  }

  async findDuplicates(p: DuplicateProbe) {
    return findDuplicates(await this.repo.listTransactions(), p);
  }

  /** Idempotent by commandId; atomic across work + payment (+ reversals). */
  async commit(
    input: CommitInput,
  ): Promise<{ saved: Transaction[]; alreadySaved: boolean }> {
    if (
      !input.commandId.trim() ||
      !validDate(input.date) ||
      input.date > this.today()
    )
      throw new Error("Invalid command or date");
    const employers = await this.employers();
    let newEmployer = input.newEmployer;
    if (newEmployer) {
      const name = newEmployer.name.trim();
      if (!name || name.length > 100 || newEmployer.id !== input.employerId)
        throw new Error("Invalid proposed employer");
      const matches = employers.filter(e => [e.name, ...e.aliases].some(alias => alias.toLocaleLowerCase() === name.toLocaleLowerCase()));
      if (matches.length > 1) throw new Error("Choose the employer before saving");
      if (matches.length === 1) {
        input = { ...input, employerId: matches[0].id };
        newEmployer = undefined;
      } else newEmployer = { id: newEmployer.id, name, aliases: [] };
    }
    if (!newEmployer && !employers.some((e) => e.id === input.employerId))
      throw new Error("Employer not found");
    for (const date of [input.earnedDate, input.receivedDate])
      if (date !== undefined && (!validDate(date) || date > this.today()))
        throw new Error("Invalid financial date");
    const { earnedPaise, paidPaise } = input;
    if (earnedPaise !== undefined && !isPaise(earnedPaise))
      throw new Error("Invalid earned amount");
    if (paidPaise !== undefined && !isPaise(paidPaise))
      throw new Error("Invalid paid amount");
    if (earnedPaise === undefined && paidPaise === undefined)
      throw new Error("Nothing to save");

    const all = await this.repo.listTransactions();
    const existing = all.filter((t) => t.commandId === input.commandId);
    if (existing.length) return { saved: existing, alreadySaved: true };

    const createdAt = this.now().toISOString();
    const base = {
      employerId: input.employerId,
      createdAt,
      commandId: input.commandId,
    };
    const txs: Transaction[] = [];
    for (const rid of new Set(input.reverseIds ?? [])) {
      const orig = all.find((t) => t.id === rid);
      if (
        !orig ||
        orig.type === "REVERSAL" ||
        orig.employerId !== input.employerId
      )
        throw new Error("Invalid reversal");
      if (all.some((t) => t.type === "REVERSAL" && t.correctsId === rid))
        throw new Error("Already reversed");
      txs.push({
        ...base,
        id: `reversal:${rid}`,
        type: "REVERSAL",
        amountPaise: orig.amountPaise,
        effectiveDate: orig.effectiveDate,
        correctsId: orig.id,
      });
    }
    if (earnedPaise !== undefined)
      txs.push({
        ...base,
        id: `${input.commandId}:work`,
        type: "WORK_LOGGED",
        amountPaise: earnedPaise,
        work: input.work || "Work",
        effectiveDate: input.earnedDate ?? input.date,
      });
    if (paidPaise !== undefined)
      txs.push({
        ...base,
        id: `${input.commandId}:pay`,
        type: "PAYMENT_RECEIVED",
        amountPaise: paidPaise,
        effectiveDate: input.receivedDate ?? input.date,
      });

    summarize([...all, ...txs]); // reject aggregate overflow before persisting any rows

    const r = await this.repo.addTransactions(txs, newEmployer);
    if (r === "DUPLICATE") {
      const again = (await this.repo.listTransactions()).filter(
        (t) => t.commandId === input.commandId,
      );
      if (!again.length) throw new Error("Concurrent ledger change");
      return { saved: again, alreadySaved: true };
    }
    return { saved: txs, alreadySaved: false };
  }

  /** Reverse a confirmed transaction (original is preserved). */
  async reverse(txId: string, commandId: string) {
    if (!commandId.trim()) throw new Error("Invalid reversal command");
    const all = await this.repo.listTransactions();
    const orig = all.find((t) => t.id === txId);
    if (!orig || orig.type === "REVERSAL") throw new Error("Cannot reverse");
    if (all.some((t) => t.type === "REVERSAL" && t.correctsId === txId))
      return { alreadySaved: true };
    const rev: Transaction = {
      id: `reversal:${txId}`,
      employerId: orig.employerId,
      type: "REVERSAL",
      amountPaise: orig.amountPaise,
      effectiveDate: orig.effectiveDate,
      createdAt: this.now().toISOString(),
      correctsId: orig.id,
      commandId,
    };
    summarize([...all, rev]);
    const r = await this.repo.addTransactions([rev]);
    return { alreadySaved: r === "DUPLICATE" };
  }

  /** Signed adjustment to earnings that references an earlier record. */
  async adjust(
    commandId: string,
    employerId: string,
    deltaPaise: number,
    correctsId: string,
    date: string,
  ) {
    if (
      !commandId.trim() ||
      !Number.isSafeInteger(deltaPaise) ||
      deltaPaise === 0 ||
      !validDate(date) ||
      date > this.today()
    )
      throw new Error("Invalid adjustment");
    const original = (await this.transactions()).find(
      (t) => t.id === correctsId,
    );
    if (
      !original ||
      original.employerId !== employerId ||
      (original.type !== "WORK_LOGGED" && original.type !== "CORRECTION") ||
      (await this.transactions()).some(
        (t) => t.type === "REVERSAL" && t.correctsId === correctsId,
      )
    )
      throw new Error("Invalid correction reference");
    const tx: Transaction = {
      id: `${commandId}:adj`,
      employerId,
      type: "CORRECTION",
      amountPaise: deltaPaise,
      effectiveDate: date,
      createdAt: this.now().toISOString(),
      correctsId,
      commandId,
    };
    summarize([...(await this.transactions()), tx]);
    return this.repo.addTransactions([tx]);
  }

  today(): string {
    return isoDate(this.now());
  }
  daysAgo(n: number): string {
    return addDays(this.today(), -n);
  }
}
