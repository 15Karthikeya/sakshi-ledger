/** Typed model requests. Device-owned user-turn/review capabilities guard writes. */
export const operations = [
  "prepare_entry",
  "revise_entry",
  "query_balance",
  "generate_statement",
  "request_clarification",
  "review_entry",
  "respond_to_review",
  "cancel_entry",
  "resume_entry",
  "inspect_history",
  "reverse_entry",
] as const;
export type Operation = (typeof operations)[number];
export interface Command {
  operation: Operation;
  target?: "active";
  draftId?: string;
  revision?: number;
  reviewId?: string;
  evidence?: string;
  decision?: "approve" | "reject";
  recordId?: string;
  clear?: ("earned" | "received" | "employer" | "work")[];
  duplicateDecision?: "another" | "replace";
  offset?: number;
  limit?: number;
  newTask?: boolean;
  reviewWhenReady?: boolean;
  deferReview?: boolean;
  finalResponse?: boolean;
  earnedDate?: string;
  receivedDate?: string;
  dailyRate?: string;
  workDays?: number;
  employerId?: string;
  employerName?: string;
  earned?: string;
  received?: string;
  amount?: string;
  date?: string;
  work?: string;
  week?: boolean;
  metric?: "balance" | "received" | "earned";
  from?: string;
  to?: string;
  employerIds?: string[];
  uncertainty?:
    "employer" | "amount" | "kind" | "date" | "ambiguous" | "unsupported";
}
const properties = {
  target: {}, draftId: {}, revision: {}, reviewId: {}, evidence: {}, decision: {}, dailyRate: {}, workDays: {},
  recordId: {}, clear: {}, duplicateDecision: {}, offset: {}, limit: {}, newTask: {}, reviewWhenReady: {}, deferReview: {}, finalResponse: {}, earnedDate: {}, receivedDate: {},
  metric: {
    type: "string",
    enum: ["balance", "received", "earned"],
    description:
      "Which actual notebook total to read. Paid/spent/given to the worker means received; money still owed means balance.",
  },
  from: {
    type: "string",
    description:
      "Inclusive YYYY-MM-DD start of a read-only query or statement.",
  },
  to: {
    type: "string",
    description: "Inclusive YYYY-MM-DD end, never later than local today.",
  },
  employerIds: {
    type: "array",
    items: { type: "string" },
    maxItems: 100,
    description:
      "Exact supplied ids when multiple employers are explicitly requested. Omit for all employers.",
  },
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
    description: "Optional work description supported by the user's words; never required for saving.",
  },
  week: { type: "boolean", description: "True for a this-week balance query." },
  uncertainty: {
    type: "string",
    enum: ["employer", "amount", "kind", "date", "ambiguous", "unsupported"],
  },
};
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
  const controls: Partial<Record<Operation, string[]>> = {
    respond_to_review: ["operation", "draftId", "revision", "reviewId", "evidence", "decision", "finalResponse"],
    cancel_entry: ["operation", "draftId", "revision", "finalResponse"],
    resume_entry: ["operation", "draftId", "revision"],
  };
  const only = controls[command.operation as Operation];
  if (only && Object.keys(command).some(k => !only.includes(k))) throw new Error("Fields conflict with the requested action");
  if (command.target !== undefined && (command.target !== "active" || !["revise_entry", "review_entry"].includes(command.operation as string)))
    throw new Error("Active targeting requires revise_entry or review_entry");
  for (const [key, item] of Object.entries(command)) {
    if (key === "operation") continue;
    if (!Object.hasOwn(properties, key))
      throw new Error("Unexpected command field");
    if (key === "offset" || key === "limit") {
      if (!Number.isSafeInteger(item) || (item as number) < (key === "offset" ? 0 : 1) || (item as number) > (key === "offset" ? 100000 : 50) || command.operation !== "inspect_history") throw new Error("Invalid history page");
    } else if (key === "workDays") {
      if (!Number.isSafeInteger(item) || (item as number) < 1 || (item as number) > 3660) throw new Error("Invalid work days");
    } else if (key === "revision") {
      if (!Number.isSafeInteger(item) || (item as number) < 1) throw new Error("Invalid revision");
    } else if (key === "clear") {
      if (!Array.isArray(item) || item.length > 4 || item.some(k => !["earned", "received", "employer", "work"].includes(k))) throw new Error("Invalid clear fields");
    } else if (key === "employerIds") {
      if (
        !Array.isArray(item) ||
        !item.length ||
        item.length > 100 ||
        item.some((id) => typeof id !== "string" || !id || id.length > 100) ||
        new Set(item).size !== item.length
      )
        throw new Error("Invalid employers");
    } else if (key === "week" || key === "newTask" || key === "reviewWhenReady" || key === "deferReview" || key === "finalResponse") {
      if (typeof item !== "boolean") throw new Error("Invalid week");
      if (key === "reviewWhenReady" && !["prepare_entry", "revise_entry", "reverse_entry"].includes(command.operation as string)) throw new Error("Invalid review option");
    } else if (
      typeof item !== "string" ||
      !item.trim() ||
      item.length > (key === "evidence" ? 4000 : key === "work" ? 160 : 100)
    )
      throw new Error("Invalid field");
  }
  for (const key of ["earned", "received", "amount", "dailyRate"])
    if (command[key] !== undefined) decimalPaise(command[key] as string);
  if (command.employerId && command.employerName)
    throw new Error("Conflicting employer");
  if (command.decision && !["approve", "reject"].includes(command.decision as string)) throw new Error("Invalid decision");
  if (command.duplicateDecision && !["another", "replace"].includes(command.duplicateDecision as string)) throw new Error("Invalid duplicate decision");
  if (command.employerIds && (command.employerId || command.employerName))
    throw new Error("Conflicting employers");
  if (
    command.metric &&
    !properties.metric.enum.includes(command.metric as string)
  )
    throw new Error("Invalid metric");
  for (const key of ["from", "to"])
    if (command[key]) {
      const date = command[key] as string;
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        new Date(date + "T12:00:00Z").toISOString().slice(0, 10) !== date
      )
        throw new Error("Invalid query date");
    }
  if (command.from && command.to && command.from > command.to)
    throw new Error("Reversed range");
  if (
    (command.from || command.to || command.metric || command.employerIds) &&
    !["query_balance", "generate_statement", "inspect_history"].includes(
      command.operation as string,
    )
  )
    throw new Error("Query fields on a write proposal");
  if (command.amount && (command.earned || command.received || command.dailyRate))
    throw new Error("Conflicting amounts");
  if ((command.dailyRate === undefined) !== (command.workDays === undefined) || (command.dailyRate !== undefined && command.earned !== undefined))
    throw new Error("Provide a daily rate and number of days together, without a guessed total");
  if (["earnedDate", "receivedDate", "dailyRate", "workDays", "deferReview"].some(key => command[key] !== undefined) &&
      !["prepare_entry", "revise_entry", "request_clarification"].includes(command.operation as string)) throw new Error("Entry fields require an entry proposal");
  for (const field of ["date", "earnedDate", "receivedDate"]) if (command[field]) {
    const date = command[field] as string;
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
