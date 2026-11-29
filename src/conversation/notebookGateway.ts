import type { ConversationController, Reply } from "./controller";
import { NotebookError } from "./notebookState";
import { validateCommand } from "./commands";

/** Capability-scoped bridge to the device's one financial executor.
 * SDK user turns and model tool proposals use different message types. A model
 * command cannot manufacture a confirmation by supplying raw text or intent.
 */
export class NotebookGateway {
  private closed = false;
  private turn?: string;
  private generation = 0;
  private cancellation = new AbortController();
  private calls = new Map<
    string,
    { digest: string; result: Promise<unknown> }
  >();
  private turns = new Map<string, { text: string; result: Promise<unknown> }>();
  constructor(
    private controller: ConversationController,
    private replied: (reply: Reply) => Promise<void>,
    private heard: (id: string, text: string) => void,
  ) {}
  invalidate() {
    this.generation++;
    this.cancellation.abort();
    this.cancellation = new AbortController();
    this.turn = undefined;
    this.controller.online.invalidate();
  }
  close() {
    this.closed = true;
    this.cancellation.abort();
    this.controller.online.invalidate();
    this.generation++;
    this.turn = undefined;
  }
  async handle(value: unknown) {
    if (
      this.closed ||
      !value ||
      typeof value !== "object" ||
      Array.isArray(value)
    )
      throw new Error("Notebook request denied");
    const v = value as Record<string, unknown>;
    const allowed: Record<string, string[]> = {
      context: ["action", "offset", "limit", "search"],
      history: ["action", "offset"],
      memory: ["action", "id", "text", "interrupted", "createdAt"],
      invalidate: ["action"],
      turn: ["action", "turnId", "text", "createdAt"],
      command: ["action", "turnId", "callId", "command"],
    };
    const keys = allowed[String(v.action)];
    if (!keys || Object.keys(v).some((k) => !keys.includes(k)))
      throw new Error("Invalid notebook request");
    if (v.createdAt !== undefined && (typeof v.createdAt !== "number" || !Number.isFinite(v.createdAt) || v.createdAt <= 0))
      throw new Error("Invalid conversation timestamp");
    if (v.action === "invalidate") { this.invalidate(); return { accepted: true }; }
    if (v.action === "history") {
      const offset = v.offset ?? 0;
      if (!Number.isSafeInteger(offset) || (offset as number) < 0) throw new Error("Invalid memory page");
      return this.controller.online.history(offset as number);
    }
    if (v.action === "memory") {
      if (typeof v.id !== "string" || v.id.length > 100 || typeof v.text !== "string" || v.text.length > 4000 ||
        (v.interrupted !== undefined && typeof v.interrupted !== "boolean")) throw new Error("Invalid conversation memory");
      this.controller.online.remember({ id: v.id, role: "assistant", text: v.text, interrupted: v.interrupted as boolean | undefined, createdAt: v.createdAt as number | undefined });
      return { accepted: true };
    }
    if (v.action === "context") {
      const context = await this.controller.online.context();
      const offset = v.offset ?? 0,
        limit = v.limit ?? 20,
        search = v.search ?? "";
      if (
        !Number.isSafeInteger(offset) ||
        (offset as number) < 0 ||
        !Number.isSafeInteger(limit) ||
        (limit as number) < 1 ||
        (limit as number) > 50 ||
        typeof search !== "string" ||
        search.length > 100
      )
        throw new Error("Invalid context page");
      const matches = context.employers.filter(
        (e) =>
          !search ||
          [e.name, ...e.aliases].some((name) =>
            name.toLocaleLowerCase().includes(search.toLocaleLowerCase()),
          ),
      );
      const page: typeof context.employers = [];
      for (const employer of matches.slice(
        offset as number,
        (offset as number) + (limit as number),
      )) {
        const projected = {
          ...employer,
          aliases: employer.aliases.slice(0, 3),
        };
        const candidate = {
          context: { ...context, employers: [...page, projected] },
        };
        if (
          new TextEncoder().encode(JSON.stringify(candidate)).byteLength > 13000
        )
          break;
        page.push(projected);
      }
      return {
        context: {
          ...context,
          employers: page,
          employerCount: context.employers.length,
          matchingCount: matches.length,
          nextOffset:
            (offset as number) + page.length < matches.length
              ? (offset as number) + page.length
              : undefined,
        },
      };
    }
    if (typeof v.turnId !== "string" || !/^[\w-]{1,100}$/.test(v.turnId))
      throw new Error("Invalid turn");
    if (v.action === "turn") {
      if (typeof v.text !== "string" || !v.text.trim() || v.text.length > 1000)
        throw new Error("Invalid input");
      const previous = this.turns.get(v.turnId);
      if (previous) {
        if (previous.text !== v.text) throw new Error("Conflicting turn");
        return previous.result;
      }
      this.cancellation.abort();
      this.cancellation = new AbortController();
      this.turn = v.turnId;
      const generation = ++this.generation;
      this.controller.online.beginTurn(v.turnId, v.text, v.createdAt as number | undefined);
      this.heard(v.turnId, v.text);
      const result = (async () => {
        const { employers: _employers, ...context } = await this.controller.online.context();
        const snapshot = this.controller.online.currentReply();
        if (snapshot && !this.closed && generation === this.generation)
          await this.replied({ ...snapshot, navigate: undefined, saved: undefined, say: "" });
        return { consumed: false, context };
      })();
      // Keep retry IDs bounded without expiring an active conversation.
      if (this.turns.size >= 256) this.turns.delete(this.turns.keys().next().value!);
      this.turns.set(v.turnId, { text: v.text, result });
      return result;
    }
    if (
      v.turnId !== this.turn ||
      typeof v.callId !== "string" ||
      !/^[\w-]{1,128}$/.test(v.callId)
    )
      throw new Error("Stale tool call");
    let command;
    try {
      command = validateCommand(v.command);
    } catch (error) {
      this.controller.online.invalidate();
      throw error;
    }
    const digest = JSON.stringify(
      Object.fromEntries(Object.entries(command).sort()),
    );
    const callKey = `${v.turnId}:${v.callId}`;
    const old = this.calls.get(callKey);
    if (old) {
      if (old.digest !== digest) throw new Error("Conflicting tool call");
      return old.result;
    }
    if (this.calls.size >= 256) this.calls.delete(this.calls.keys().next().value!);
    const generation = this.generation;
    const signal = this.cancellation.signal;
    const result = (async () => {
      if (this.closed || generation !== this.generation)
        throw new Error("Stale proposal");
      let reply: Reply;
      try {
        reply = await this.controller.online.execute(command, v.turnId as string, signal);
      } catch (error) {
        if (this.closed || generation !== this.generation) throw new Error("Obsolete request; inspect the notebook for any committed outcome");
        return { error: true, code: error instanceof NotebookError ? "proposal_rejected" : "outcome_unconfirmed",
          message: error instanceof NotebookError ? error.message : "Check the notebook before retrying. No rollback or successful save is assumed." };
      }
      if (this.closed || generation !== this.generation)
        throw new Error("Stale proposal");
      await this.replied(reply);
      // Exact amounts/answers and current draft. No arbitrary DB access.
      return { reply: voiceReply(reply) };
    })();
    this.calls.set(callKey, { digest, result });
    return result;
  }
}

/** Bounded disclosure: aggregate facts and explicitly requested record history only. */
function voiceReply(reply: Reply) {
  const result = {
    say: reply.say,
    phase: reply.phase,
    expectsAnswer: reply.expectsAnswer,
    ignored: reply.ignored,
    draft: reply.draft,
    saved: !!reply.saved?.length,
    savedCount: reply.saved?.length ?? 0,
    alreadySaved: reply.alreadySaved,
    navigate: reply.navigate,
    queryResult: reply.queryResult
      ? {
          ...reply.queryResult,
          rows: reply.queryResult.rows.slice(0, 8),
          employerCount: reply.queryResult.rows.length,
        }
      : undefined,
    balances: reply.balances?.slice(0, 8),
    reviewId: reply.reviewId,
    missing: reply.missing,
    history: [] as NonNullable<Reply["history"]>,
    historyNextOffset: reply.historyNextOffset,
    historyTruncated: reply.historyTruncated,
  };
  for (const row of reply.history ?? []) {
    result.history.push(row);
    if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 13000) {
      result.history.pop();
      result.historyNextOffset = (reply.historyOffset ?? 0) + result.history.length;
      result.historyTruncated = true;
      break;
    }
  }
  return result;
}
