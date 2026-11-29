export type InternalStatus =
  "disabled" | "starting" | "ready" | "unavailable" | "stopped";
export interface RuntimeState {
  enabled: boolean;
  media: { status: InternalStatus; ownership: string };
  worker: { status: InternalStatus; ownership: string };
  providers: { stt: boolean; llm: boolean; tts: boolean };
  reason: string;
}
let state: RuntimeState = {
  enabled: false,
  media: { status: "disabled", ownership: "none" },
  worker: { status: "disabled", ownership: "none" },
  providers: { stt: false, llm: false, tts: false },
  reason: "backend_not_managed",
};
export function acceptRuntimeState(value: unknown) {
  if (!value || typeof value !== "object") return;
  const v = value as RuntimeState;
  const statuses = new Set([
    "disabled",
    "starting",
    "ready",
    "unavailable",
    "stopped",
  ]);
  if (
    typeof v.enabled !== "boolean" ||
    !statuses.has(v.media?.status) ||
    !statuses.has(v.worker?.status) ||
    typeof v.reason !== "string" ||
    !v.providers ||
    ["stt", "llm", "tts"].some(
      (key) =>
        typeof v.providers[key as keyof typeof v.providers] !== "boolean",
    )
  )
    return;
  state = v;
}
export const runtimeState = () => state;
export const engineReady = () =>
  state.enabled &&
  state.media.status === "ready" &&
  state.worker.status === "ready" &&
  state.providers.llm;
export function canStartVoice(textOnly: boolean, audio: boolean) {
  return (
    engineReady() &&
    (textOnly || state.providers.stt) &&
    (!audio || state.providers.tts)
  );
}
