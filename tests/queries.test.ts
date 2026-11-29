import { describe, it, expect } from "vitest";
import { queryPeriod } from "../src/nlu/queries";
import { parseUtterance } from "../src/nlu/parser";
import { setup } from "./helpers";
import { validateCommand } from "../src/conversation/commands";
import { commandToParsed } from "../src/nlu/commandAdapter";
const employer = {
  id: "s",
  name: "Sharma",
  aliases: [],
  createdAt: "2026-01-01",
};
const ctx = { employers: [employer], today: "2026-05-31", hasDraft: false };
describe("date-scoped read queries", () => {
  it.each([
    ["last five days", "2026-05-27", "2026-05-31"],
    ["last 6 days", "2026-05-26", "2026-05-31"],
    ["one month ago", "2026-04-01", "2026-04-30"],
    ["2 months before", "2026-03-01", "2026-03-31"],
    ["last 2 months", "2026-03-31", "2026-05-31"],
    ["last month", "2026-04-01", "2026-04-30"],
    ["గత ఐదు రోజుల్లో", "2026-05-27", "2026-05-31"],
    ["पिछले पांच दिनों में", "2026-05-27", "2026-05-31"],
    ["from 2026-02-01 to 2026-02-28", "2026-02-01", "2026-02-28"],
  ])("composes period %s", (text, from, to) =>
    expect(queryPeriod(text, ctx.today)).toMatchObject({
      from,
      to,
      recognized: true,
      ambiguous: false,
    }),
  );
  it.each([
    "How much did Sharma pay me last five days?",
    "How much has Sharma received last 6 days?",
    "Sharma payments one month ago",
    "గత ఐదు రోజుల్లో శర్మ ఎంత చెల్లించారు",
    "पिछले पांच दिनों में शर्मा ने कितना दिया",
  ])(
    "reads payment question without turning period digits into money: %s",
    (text) => {
      const p = parseUtterance(text, ctx);
      expect(p.intent).toBe("QUERY_BALANCE");
      expect(p.query?.metric).toBe("received");
      expect(p.paidPaise).toBeUndefined();
      expect(p.employer.status).toBe("match");
    },
  );
  it("keeps payment statements on the confirmation path", () =>
    expect(parseUtterance("Sharma received 500", ctx).intent).toBe(
      "LOG_PAYMENT",
    ));
  it("preserves uncertainty and rejects invented date ranges", () => {
    expect(queryPeriod("last 0 days", ctx.today).ambiguous).toBe(true);
    expect(
      queryPeriod("from 2026-05-31 to 2026-04-01", ctx.today).ambiguous,
    ).toBe(true);
    expect(queryPeriod("last several months", ctx.today).ambiguous).toBe(true);
    expect(() =>
      commandToParsed(
        { operation: "query_balance", metric: "received", from: "2026-06-01" },
        "",
        ctx,
      ),
    ).toThrow();
    expect(() =>
      validateCommand({ operation: "prepare_entry", metric: "received" }),
    ).toThrow();
    expect(() =>
      commandToParsed(
        { operation: "query_balance", employerIds: ["fake"] },
        "",
        ctx,
      ),
    ).toThrow();
  });
  it("answers received, per-employer debt, and follow-up periods from saved records", async () => {
    const s = setup("en-IN", "2026-05-31");
    const a = await s.ledger.addEmployer("Sharma"),
      b = await s.ledger.addEmployer("Anjali");
    for (const [employerId, date, earnedPaise, paidPaise] of [
      [a.id, "2026-04-05", 100000, undefined],
      [a.id, "2026-04-10", undefined, 20000],
      [a.id, "2026-05-28", undefined, 30000],
      [b.id, "2026-05-30", 80000, undefined],
    ] as const)
      await s.ledger.commit({
        commandId: crypto.randomUUID(),
        employerId,
        date,
        earnedPaise,
        paidPaise,
      });
    const p = await s.ctl.handle("How much has Sharma paid me last five days?");
    expect(p.queryResult?.totalPaise).toBe(30000);
    const past = await s.ctl.handle("one month ago");
    expect(past.queryResult?.totalPaise).toBe(20000);
    expect(past.queryResult?.rows).toHaveLength(1);
    const all = await s.ctl.handle("How much total do all employers owe me?");
    expect(all.queryResult?.totalPaise).toBe(130000);
    expect(all.queryResult?.rows).toHaveLength(2);
    const before = (await s.ledger.transactions()).length;
    await s.ctl.handle("How much did Sharma and Anjali receive last 6 days?");
    expect((await s.ledger.transactions()).length).toBe(before);
  });
});

it("uses the compositional number parser and preserves unsupported time uncertainty", () => {
  expect(queryPeriod("last twenty five days", "2026-05-31")).toMatchObject({
    from: "2026-05-07",
    to: "2026-05-31",
    ambiguous: false,
  });
  for (const text of ["last -5 days", "last 1.5 days", "in April"])
    expect(queryPeriod(text, "2026-05-31").ambiguous).toBe(true);
});
it("does not turn an unknown named employer into an all-employer query", () => {
  expect(
    parseUtterance("How much did Vikram pay me last five days?", ctx).employer
      .status,
  ).toBe("unknown");
});

it("keeps a shared employer alias ambiguous and supports explicitly named employers", () => {
  const other = { ...employer, id: "b", name: "Other", aliases: ["Sharma"] };
  const p = parseUtterance("How much did Sharma pay me?", {
    ...ctx,
    employers: [employer, other],
  });
  expect(p.employer.status).toBe("ambiguous");
  expect(p.query?.employerIds).toBeUndefined();
  const multi = parseUtterance(
    "How much have Sharma and Anjali paid me last five days?",
    {
      ...ctx,
      employers: [employer, { ...other, name: "Anjali", aliases: [] }],
    },
  );
  expect(multi.query?.employerIds).toEqual(["s", "b"]);
});

it("a yes after an unclear read query cannot approve an older draft", async () => {
  const s = setup();
  await s.ledger.addEmployer("Sharma");
  await s.ctl.handle("Sharma earned 500");
  const reply = await s.ctl.handle(
    "How much has Sharma paid me last several months?",
  );
  expect(reply.phase).toBe("CLARIFYING");
  await s.ctl.handle("yes");
  expect(await s.ledger.transactions()).toHaveLength(0);
});
