/** Application receipts around the native AgentSession, not another execution loop. */
export type TurnStatus = "submitted" | "accepted" | "processing" | "awaiting_clarification"
  | "awaiting_authorization" | "completed" | "interrupted" | "failed" | "uncertain";
export interface TurnReceipt {
  id: string;
  text: string;
  order: number;
  status: TurnStatus;
  responseId?: string;
  resumable: boolean;
  committing?: boolean;
  draftId?: string;
  draftIds?: string[];
  failure?: "timeout" | "rate_limit" | "capacity" | "context" | "network" | "permanent";
  retryAt?: number;
  recoveryAttempts?: number;
  failureAnnounced?: boolean;
}
export type ReviewStatus = "prepared" | "awaiting_authorization" | "superseded" | "expired" | "saving" | "saved" | "uncertain";
export interface ReviewView {
  id: string;
  draftId: string;
  revision: number;
  status: ReviewStatus;
  canSave: boolean;
  canRespond: boolean;
  expiresAt: number;
}
export interface DraftActions {
  canSave: boolean;
  canCancel: boolean;
  canReview: boolean;
  pending: boolean;
}
