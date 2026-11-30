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

const sampleEmployer = "Lakshmi";

async function seedGuest(ledger: LedgerService) {
  const employer = await ledger.addEmployer(sampleEmployer);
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
    id: "work",
    label: "Practice work",
    text: {
      "te-IN": `Ivala ${sampleEmployer} gari intlo 500 rupayala pani chesanu`,
      "hi-IN": `${sampleEmployer} ji ke ghar aaj 500 rupaye ka kaam kiya`,
      "en-IN": `I worked for ${sampleEmployer} and earned 500 rupees`,
    },
  },
  {
    id: "payment",
    label: "Practice payment",
    text: {
      "te-IN": `${sampleEmployer} gari daggara nunchi 200 rupayalu icharu`,
      "hi-IN": `${sampleEmployer} ji se 200 rupaye mile`,
      "en-IN": `${sampleEmployer} paid me 200 rupees`,
    },
  },
  {
    id: "balance",
    label: "Practice balance",
    text: {
      "te-IN": `${sampleEmployer} gari baki entha?`,
      "hi-IN": `${sampleEmployer} ji ka kitna baaki hai?`,
      "en-IN": `How much does ${sampleEmployer} owe me?`,
    },
  },
  {
    id: "statement",
    label: "Practice statement",
    text: {
      "te-IN": `${sampleEmployer} gari statement`,
      "hi-IN": `${sampleEmployer} ji ka statement`,
      "en-IN": `Show me a statement for ${sampleEmployer}`,
    },
  },
] as const;
