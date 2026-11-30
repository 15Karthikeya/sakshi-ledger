import { ConversationController } from "../conversation/controller";
import { LedgerService } from "../domain/ledgerService";
import type { Lang } from "../domain/types";
import { DeterministicResolver } from "../nlu/parser";
import { IndexedDbRepository, MemoryRepository } from "../storage/repository";
import type { Workspace } from "./preferences";

export type Mode = "real" | "practice";
export interface Session {
  mode: Mode;
  ledger: LedgerService;
  controller: ConversationController;
  revision?: string;
  clear: () => Promise<void>;
  ready: Promise<void>;
}

/** Real mode = IndexedDB. Practice mode = isolated in-memory records that never touch the real notebook. */
export function createSession(mode: Mode, getLang: () => Lang, workspace: Workspace): Session {
  const repo = mode === "real"
    ? new IndexedDbRepository(workspace.kind === "account" ? `sakshi-account-${workspace.id}` : undefined)
    : new MemoryRepository();
  const ledger = new LedgerService(repo);
  return {
    mode,
    ledger,
    revision: repo instanceof IndexedDbRepository ? repo.revision : undefined,
    clear: () => repo.clearAll(),
    ready: workspace.kind === "guest" ? seedGuest(ledger) : Promise.resolve(),
    controller: new ConversationController({
      ledger,
      resolver: new DeterministicResolver(),
      getLang,
    }),
  };
}

async function seedGuest(ledger: LedgerService) {
  const employer = await ledger.addEmployer("Lakshmi");
  await ledger.commit({
    commandId: "sample-work",
    employerId: employer.id,
    date: ledger.today(),
    earnedPaise: 80_000,
    paidPaise: 30_000,
  });
}

export const PRACTICE = [
  {
    id: "te",
    label: "Telugu work",
    text: "Ivala Sharma gari intlo pani chesanu, 500 baaki undi",
  },
  { id: "hi", label: "Hindi payment", text: "Sharma ji se 200 rupaye mile" },
  { id: "q", label: "Balance", text: "Sharma ji ka kitna baaki hai?" },
  { id: "st", label: "Statement", text: "Sharma ji ka statement" },
];
