import { decimalPaise, validateCommand } from "../conversation/commands";
import type { Parsed, ParseContext } from "./parser";
import { resolveEmployer } from "./employers";

/** All provider outputs pass this boundary; only the controller may confirm. */
export function commandToParsed(
  value: unknown,
  raw: string,
  ctx: ParseContext,
): Parsed {
  const command = validateCommand(value);
  if (command.date && command.date > ctx.today) throw new Error("Future date");
  if (
    (command.from && command.from > ctx.today) ||
    (command.to && command.to > ctx.today)
  )
    throw new Error("Future query range");
  if (
    command.employerIds?.some((id) => !ctx.employers.some((e) => e.id === id))
  )
    throw new Error("Unknown employer id");
  const employer = command.employerId
    ? ctx.employers.find((e) => e.id === command.employerId)
    : undefined;
  if (command.employerId && !employer) throw new Error("Unknown employer id");
  let resolution = employer
    ? { status: "match" as const, employer }
    : command.employerName
      ? resolveEmployer(command.employerName, ctx.employers, { bare: true })
      : { status: "none" as const };
  if (resolution.status === "none" && command.employerName)
    resolution = { status: "unknown", name: command.employerName };
  const fields: Parsed = {
    raw,
    yes: false,
    no: false,
    intent: "CLARIFY",
    employer: resolution,
    earnedPaise: command.earned ? decimalPaise(command.earned) : undefined,
    paidPaise: command.received ? decimalPaise(command.received) : undefined,
    neutralPaise: command.amount ? decimalPaise(command.amount) : undefined,
    date: command.date,
    work: command.work,
    week: command.week,
    query:
      command.operation === "query_balance" ||
      command.operation === "generate_statement"
        ? {
            metric: command.metric ?? "balance",
            from: command.from,
            to: command.to ?? command.date,
            employerIds: command.employerIds,
          }
        : undefined,
    ambiguousDate: command.uncertainty === "date",
    extraAmounts: command.uncertainty === "ambiguous",
  };
  if (command.operation === "request_clarification")
    return { ...fields, intent: "CLARIFY", extraAmounts: true };
  if (command.operation === "query_balance")
    return { ...fields, intent: "QUERY_BALANCE" };
  if (command.operation === "generate_statement")
    return { ...fields, intent: "GENERATE_STATEMENT" };
  return {
    ...fields,
    intent: ctx.hasDraft
      ? "CORRECT"
      : fields.earnedPaise !== undefined
        ? "LOG_WORK"
        : fields.paidPaise !== undefined
          ? "LOG_PAYMENT"
          : "CLARIFY",
  };
}
