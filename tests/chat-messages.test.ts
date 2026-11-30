import { describe, expect, it } from "vitest";
import { upsertChatMessage, type ChatMessage } from "../src/ui/chatMessages";

describe("chat save receipts", () => {
  it("keeps user messages and earlier replies when a save replaces the current streaming reply", () => {
    const rows: ChatMessage[] = [
      { id: "work", role: "user", text: "Rahul work 2000 yesterday", turnId: "work", order: 2 },
      { id: "reply:work", role: "assistant", text: "Rahul: ₹2,000 work. Is that correct?", turnId: "work", order: 3 },
      { id: "yes", role: "user", text: "Yes", turnId: "yes", order: 4 },
      { id: "reply:yes", role: "assistant", text: "Saved", turnId: "yes", order: 5 },
    ];
    const receipt: ChatMessage = { id: "reply:yes", role: "assistant", turnId: "yes", order: 5,
      text: "Saved. Rahul: ₹2,000 is still pending.", receipt: true };
    const saved = upsertChatMessage(rows, receipt);
    expect(saved.slice(0, 3)).toEqual(rows.slice(0, 3));
    expect(saved).toHaveLength(4);
    expect(saved.at(-1)).toEqual(receipt);
    expect(upsertChatMessage(saved, { ...receipt, text: "Saved.", receipt: undefined })).toBe(saved);
    expect(upsertChatMessage(saved, receipt)).toHaveLength(4);
  });

  it("orders a delayed user transcript before its receipt without moving earlier conversations", () => {
    const receipt: ChatMessage = { id: "reply:pay", role: "assistant", turnId: "pay", order: 9,
      text: "Saved. Rahul: ₹1,200 is still pending.", receipt: true };
    const saved = upsertChatMessage([], receipt);
    const rows = upsertChatMessage(saved, { id: "pay", role: "user", text: "Yes, save", turnId: "pay", order: 8 });
    expect(rows.map(row => row.role)).toEqual(["user", "assistant"]);
    expect(rows[1].text).toContain("1,200 is still pending");
  });
});
