export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  turnId?: string;
  order?: number;
  interrupted?: boolean;
  receipt?: boolean;
}

/** A verified save reply stays complete even if its transcription arrives late. */
export function upsertChatMessage(rows: ChatMessage[], message: ChatMessage): ChatMessage[] {
  const index = rows.findIndex(row => row.id === message.id);
  if (index >= 0 && rows[index].receipt && !message.receipt) return rows;
  const next = [...rows];
  if (index < 0) next.push(message); else next[index] = message;
  return next.sort((a, b) => (a.order ?? -1) - (b.order ?? -1)).slice(-60);
}
