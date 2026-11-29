import { useEffect, useRef, useState } from "react";
import type { Lang } from "../domain/types";
import type { VoiceKit } from "./voice";
import { cloudReadbackAllowed } from "./voice";

export function usePlayback(kit: VoiceKit, lang: Lang, context: string) {
  const [speaking, setSpeaking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [consentRequired, setConsentRequired] = useState(false);
  const turn = useRef(0);
  const stop = () => {
    turn.current++;
    kit.playback.stop();
    setSpeaking(false);
  };
  useEffect(() => {
    stop();
    setFailed(false);
    setConsentRequired(false);
    const hidden = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      turn.current++;
      kit.playback.stop();
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [kit, lang, context]);
  async function speak(text: string) {
    if (!cloudReadbackAllowed()) {
      setConsentRequired(true);
      return;
    }
    setConsentRequired(false);
    const current = ++turn.current;
    setSpeaking(true);
    setFailed(false);
    try {
      await kit.playback.speak(text, lang);
    } catch {
      if (turn.current === current) setFailed(true);
    } finally {
      if (turn.current === current) setSpeaking(false);
    }
  }
  return { speaking, failed, consentRequired, speak, stop };
}
