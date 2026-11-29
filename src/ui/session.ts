import { ConversationController } from "../conversation/controller";
import { LedgerService } from "../domain/ledgerService";
import type { Lang } from "../domain/types";
import {
  HybridResolver,
  cloudUnderstandingAllowed,
  type InterpretationStatus,
} from "../nlu/hybrid";
import { IndexedDbRepository, MemoryRepository } from "../storage/repository";

export type Mode = "real" | "practice";
export interface Session {
  mode: Mode;
  ledger: LedgerService;
  controller: ConversationController;
  interpretation?: InterpretationStatus;
}

/** Real mode = IndexedDB. Practice mode = isolated in-memory records that never touch the real notebook. */
export function createSession(
  mode: Mode,
  getLang: () => Lang,
  modelAvailable: () => boolean = () => false,
): Session {
  const repo =
    mode === "real" ? new IndexedDbRepository() : new MemoryRepository();
  const ledger = new LedgerService(repo);
  const session = { mode, ledger } as Session;
  session.controller = new ConversationController({
    ledger,
    resolver: new HybridResolver(
      () => modelAvailable() && cloudUnderstandingAllowed(),
      (status) => {
        session.interpretation = status;
      },
    ),
    getLang,
  });
  return session;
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
