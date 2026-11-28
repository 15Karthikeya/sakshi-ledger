import { ConversationController } from "../src/conversation/controller";
import { LedgerService } from "../src/domain/ledgerService";
import type { Lang } from "../src/domain/types";
import { DeterministicResolver } from "../src/nlu/parser";
import { MemoryRepository } from "../src/storage/repository";

export function setup(lang: Lang = "en-IN", date = "2026-11-28") {
  let n = 0;
  const repo = new MemoryRepository();
  const state = { lang, now: new Date(`${date}T10:00:00`) };
  const ledger = new LedgerService(repo, () => state.now, () => `id${++n}`);
  const ctl = new ConversationController({ ledger, resolver: new DeterministicResolver(), getLang: () => state.lang, now: () => state.now, newId: () => `cmd${++n}` });
  return { repo, ledger, ctl, state };
}
