/** Transport-neutral proposals. No proposal can authorize a database write. */
export const operations = [
  "prepare_entry",
  "revise_entry",
  "query_balance",
  "generate_statement",
  "request_clarification",
] as const;
export type Operation = (typeof operations)[number];
export interface Command {
  operation: Operation;
  employerId?: string;
  employerName?: string;
  earned?: string;
  received?: string;
  amount?: string;
  date?: string;
  work?: string;
  week?: boolean;
  uncertainty?:
    "employer" | "amount" | "kind" | "date" | "ambiguous" | "unsupported";
}
const properties = {
  employerId: {
    type: "string",
    description: "An exact supplied employer id; never invent an id.",
  },
  employerName: {
    type: "string",
    description:
      "Employer name explicitly spoken by the user, if not resolved.",
  },
  earned: {
    type: "string",
    description:
      "Total work earnings in INR, decimal digits, e.g. 500.25. Never a rate.",
  },
  received: {
    type: "string",
    description: "Total payment received in INR decimal digits.",
  },
  amount: {
    type: "string",
    description: "Amount in INR when earned versus received is unspecified.",
  },
  date: {
    type: "string",
    description:
      "Explicit date in YYYY-MM-DD using the provided local today. Do not guess ambiguous kal.",
  },
  work: {
    type: "string",
    description: "Short work description supported by the user's words.",
  },
  week: { type: "boolean", description: "True for a this-week balance query." },
  uncertainty: {
    type: "string",
    enum: ["employer", "amount", "kind", "date", "ambiguous", "unsupported"],
  },
};
const descriptions: Record<Operation, string> = {
  prepare_entry:
    "Propose work earnings, received payment, or both. This only creates a draft for human review.",
  revise_entry:
    "Revise only fields changed in the current pending draft. Never commit or approve it.",
  query_balance:
    "Read actual balance from the local notebook. Never calculate or invent the answer.",
  generate_statement: "Open a statement computed by the notebook.",
  request_clarification:
    "Preserve the draft and ask about uncertainty or an unsupported request. Never guess amounts or employers.",
};
export const commandTools = operations.map((name) => ({
  type: "function",
  function: {
    name,
    description: descriptions[name],
    parameters: { type: "object", properties, additionalProperties: false },
  },
}));

/** Exact decimal conversion shared by model and local adapters. No float money. */
export function decimalPaise(value: string): number {
  if (!/^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(value))
    throw new Error("Invalid INR amount");
  const [whole, fraction = ""] = value.split(".");
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(result) || result <= 0)
    throw new Error("Invalid INR amount");
  return result;
}
export function validateCommand(value: unknown): Command {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid command");
  const command = value as Record<string, unknown>;
  if (!operations.includes(command.operation as Operation))
    throw new Error("Unknown operation");
  for (const [key, item] of Object.entries(command)) {
    if (key === "operation") continue;
    if (!Object.hasOwn(properties, key))
      throw new Error("Unexpected command field");
    if (key === "week") {
      if (typeof item !== "boolean") throw new Error("Invalid week");
    } else if (
      typeof item !== "string" ||
      !item.trim() ||
      item.length > (key === "work" ? 160 : 100)
    )
      throw new Error("Invalid field");
  }
  for (const key of ["earned", "received", "amount"])
    if (command[key] !== undefined) decimalPaise(command[key] as string);
  if (command.employerId && command.employerName)
    throw new Error("Conflicting employer");
  if (command.amount && (command.earned || command.received))
    throw new Error("Conflicting amounts");
  if (command.date) {
    const date = command.date as string;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(date + "T12:00:00Z").toISOString().slice(0, 10) !== date
    )
      throw new Error("Invalid date");
  }
  if (
    command.uncertainty &&
    !properties.uncertainty.enum.includes(command.uncertainty as string)
  )
    throw new Error("Invalid uncertainty");
  return command as unknown as Command;
}
