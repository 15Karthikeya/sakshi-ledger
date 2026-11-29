import type { ConversationController, Reply } from "./controller";
import { validateCommand } from "./commands";

/** Capability-scoped bridge to the device's one financial executor.
 * SDK user turns and model tool proposals use different message types. A model
 * command cannot manufacture a confirmation by supplying raw text or intent.
 */
export class NotebookGateway {
  private closed = false;
  private turn?: string;
  private generation = 0;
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
  close() {
    this.closed = true;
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
      turn: ["action", "turnId", "text"],
      command: ["action", "turnId", "callId", "command"],
    };
    const keys = allowed[String(v.action)];
    if (!keys || Object.keys(v).some((k) => !keys.includes(k)))
      throw new Error("Invalid notebook request");
    if (v.action === "context") {
      const { signal, ...context } =
        await this.controller.conversationContext();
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
      if (this.turns.size >= 128) throw new Error("Session limit");
      this.turn = v.turnId;
      const generation = ++this.generation;
      this.heard(v.turnId, v.text);
      const result = (async () => {
        const reply = await this.controller.preflight(v.text as string);
        if (this.closed || generation !== this.generation)
          return { consumed: true };
        if (reply) await this.replied(reply);
        return {
          consumed: !!reply,
          reply: reply ? voiceReply(reply) : undefined,
        };
      })();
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
      this.controller.invalidateConfirmation();
      throw error;
    }
    const digest = JSON.stringify(
      Object.fromEntries(Object.entries(command).sort()),
    );
    const old = this.calls.get(v.callId);
    if (old) {
      if (old.digest !== digest) throw new Error("Conflicting tool call");
      return old.result;
    }
    if (this.calls.size >= 128) throw new Error("Session limit");
    const generation = this.generation;
    const result = (async () => {
      if (this.closed || generation !== this.generation)
        throw new Error("Stale proposal");
      const reply = await this.controller.propose(command);
      if (this.closed || generation !== this.generation)
        throw new Error("Stale proposal");
      await this.replied(reply);
      // Exact amounts/answers and current draft. No arbitrary DB access.
      return { reply: voiceReply(reply) };
    })();
    this.calls.set(v.callId, { digest, result });
    return result;
  }
}

/** Explicit disclosure projection: saved rows/history never go into model context. */
function voiceReply(reply: Reply) {
  return {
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
  };
}
