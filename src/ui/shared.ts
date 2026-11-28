import type { Employer, Lang, Transaction } from "../domain/types";
import type { VoiceMetricsCollector } from "../voice/metrics";
import type { Session } from "./session";
import type { VoiceKit } from "./voice";

export interface Shared {
  session: Session; lang: Lang; employers: Employer[]; txs: Transaction[]; refresh: () => Promise<void>;
  kit: VoiceKit; metrics: VoiceMetricsCollector; workerName: string;
}
