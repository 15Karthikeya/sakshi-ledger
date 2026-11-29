import { fetchBounded } from "../voice/http";
import { commandToParsed } from "./commandAdapter";
import {
  DeterministicResolver,
  type IntentResolver,
  type Parsed,
  type ParseContext,
} from "./parser";

export interface InterpretationStatus {
  engine: "local" | "llm";
  outcome: "local" | "completed" | "fallback";
  durationMs: number;
}
export function cloudUnderstandingAllowed() {
  try {
    return localStorage.getItem("sakshi.cloudUnderstanding") === "on";
  } catch {
    return false;
  }
}
export class HybridResolver implements IntentResolver {
  private unavailableUntil = 0;
  constructor(
    private enabled: () => boolean,
    private observed?: (status: InterpretationStatus) => void,
    private local: IntentResolver = new DeterministicResolver(),
  ) {}
  async resolve(text: string, ctx: ParseContext): Promise<Parsed> {
    const started = performance.now();
    const local = await this.local.resolve(text, ctx);
    const finish = (
      result: Parsed,
      engine: InterpretationStatus["engine"],
      outcome: InterpretationStatus["outcome"],
    ) => {
      this.observed?.({
        engine,
        outcome,
        durationMs: performance.now() - started,
      });
      return result;
    };
    // Confirmation, selection and cancellation never depend on a model. Invalid
    // financial syntax cannot be laundered through a more permissive provider.
    if (
      !this.enabled() ||
      Date.now() < this.unavailableUntil ||
      local.invalidAmount ||
      local.negatedPayment ||
      ["CONFIRM", "CANCEL", "REPEAT"].includes(local.intent) ||
      (ctx.pending && ctx.pending !== "WHAT_CHANGE")
    )
      return finish(local, "local", "local");
    try {
      const { signal, ...context } = ctx;
      const response = await fetchBounded("/api/interpret", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sakshi-Cloud-Consent": "on",
        },
        body: JSON.stringify({ text, context }),
        signal,
        timeoutMs: 4500,
      });
      if (!response.ok) throw new Error("Interpretation unavailable");
      const result = commandToParsed(await response.json(), text, ctx);
      if (!this.enabled()) return finish(local, "local", "local");
      return finish(result, "llm", "completed");
    } catch {
      ctx.signal?.throwIfAborted();
      this.unavailableUntil = Date.now() + 30000;
      return finish(local, "local", "fallback");
    }
  }
}
