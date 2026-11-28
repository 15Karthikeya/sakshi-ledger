import { describe, expect, it } from "vitest";
import { parseUtterance } from "../src/nlu/parser";
import type { Employer } from "../src/domain/types";

const E = (id: string, name: string, label?: string): Employer => ({ id, name, aliases: [], label });
const ctx = (employers: Employer[] = [], hasDraft = false) => ({ employers, today: "2026-11-28", hasDraft });

describe("parser", () => {
  it("Tenglish: work + pending amount", () => {
    const p = parseUtterance("Ivala Sharma gari intlo pani chesanu, 500 baaki undi", ctx());
    expect(p).toMatchObject({ intent: "LOG_WORK", earnedPaise: 50000, date: "2026-11-28" });
    expect(p.employer).toMatchObject({ status: "unknown", name: "Sharma" });
  });
  it("Hinglish: multiple amounts become earnings + payment", () => {
    const p = parseUtterance("Aaj Sharma ji ke ghar 500 ka kaam kiya, 200 rupaye mile", ctx());
    expect(p).toMatchObject({ intent: "LOG_WORK", earnedPaise: 50000, paidPaise: 20000 });
  });
  it("separates a work and payment amount without transcript punctuation", () => {
    const p = parseUtterance("Ivala Sharma gari intlo 500 pani chesanu 200 icharu", ctx());
    expect(p).toMatchObject({ earnedPaise: 50000, paidPaise: 20000, extraAmounts: false });
  });
  it("number words and Indian formats", () => {
    expect(parseUtterance("paanch sau ka kaam kiya Sharma ji", ctx()).earnedPaise).toBe(50000);
    expect(parseUtterance("Sharma gari intlo 5,000 pani chesanu", ctx()).earnedPaise).toBe(500000);
    expect(parseUtterance("do hazaar mile Sharma ji se", ctx()).paidPaise).toBe(200000);
  });
  it("negation never becomes a payment", () => {
    const p = parseUtterance("I didn't receive ₹500", ctx());
    expect(p.intent).toBe("CLARIFY");
    expect(p.negatedPayment).toBe(true);
    expect(p.paidPaise).toBeUndefined();
    expect(parseUtterance("Sharma ji ne 500 nahi diye", ctx()).negatedPayment).toBe(true);
  });
  it("balance queries", () => {
    expect(parseUtterance("Sharma ji ka kitna baaki hai?", ctx([E("1", "Sharma")])).intent).toBe("QUERY_BALANCE");
    expect(parseUtterance("Naaku mottham entha raavali?", ctx()).intent).toBe("QUERY_BALANCE");
    expect(parseUtterance("How much did I earn this week?", ctx()).week).toBe(true);
  });
  it("similar employers are ambiguous; label disambiguates", () => {
    const es = [E("1", "Sharma", "Banjara Hills"), E("2", "Sharma", "Madhapur")];
    expect(parseUtterance("Sharma ji ke ghar 500 ka kaam", ctx(es)).employer.status).toBe("ambiguous");
    expect(parseUtterance("Sharma Madhapur 500 ka kaam", ctx(es)).employer).toMatchObject({ status: "match", employer: { id: "2" } });
  });
  it("corrections while a draft exists", () => {
    const es = [E("1", "Reddy")];
    expect(parseUtterance("Kaadu, Reddy garu", ctx(es, true))).toMatchObject({ intent: "CORRECT", employer: { status: "match" } });
    expect(parseUtterance("Avunu, ninna", ctx(es, true))).toMatchObject({ intent: "CORRECT", date: "2026-11-27" });
    expect(parseUtterance("Kaadu, 600 pani chesanu", ctx(es, true))).toMatchObject({ intent: "CORRECT", earnedPaise: 60000 });
    expect(parseUtterance("Avunu", ctx(es, true)).intent).toBe("CONFIRM");
  });
  it("Devanagari and Telugu script", () => {
    expect(parseUtterance("आज शर्मा जी के यहाँ ५०० का काम किया", ctx([E("1", "Sharma")]))).toMatchObject({ earnedPaise: 50000, employer: { status: "match" } });
    expect(parseUtterance("శర్మ గారి ఇంట్లో 500 పని చేశాను", ctx([E("1", "Sharma")])).earnedPaise).toBe(50000);
  });
});
