import { randomUUID } from "node:crypto";
import {
  AccessToken,
  RoomAgentDispatch,
  RoomConfiguration,
  TrackSource,
} from "livekit-server-sdk";

export function liveVoiceAvailable(env: NodeJS.ProcessEnv = process.env) {
  return (
    (env.NODE_ENV === "development" || (env.SAKSHI_CONTAINER === "true" && env.SAKSHI_MANAGED_BACKEND === "true")) &&
    env.LIVEKIT_ENABLED === "true" &&
    !!(env.LIVEKIT_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET)
  );
}
/** Local-development issuer only; public deployment needs authenticated identity. */
export async function issueVoiceSession(
  lang: string,
  env: NodeJS.ProcessEnv = process.env,
  audio = true,
  textOnly = false,
) {
  if (!liveVoiceAvailable(env)) throw new Error("Live voice unavailable");
  if (!["te-IN", "hi-IN", "en-IN"].includes(lang))
    throw new Error("Invalid language");
  const room = `sakshi-${randomUUID()}`;
  const identity = `worker-${randomUUID()}`;
  const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
    identity,
    ttl: "1h",
    metadata: JSON.stringify({ lang }),
  });
  token.addGrant({
    roomJoin: true,
    room,
    canSubscribe: true,
    canPublish: !textOnly,
    canPublishData: true,
    canPublishSources: textOnly ? [] : [TrackSource.MICROPHONE],
  });
  token.roomConfig = new RoomConfiguration({
    agents: [
      new RoomAgentDispatch({
        agentName: "sakshi-voice",
        metadata: JSON.stringify({ identity, lang, audio, textOnly }),
      }),
    ],
    emptyTimeout: 60,
    maxParticipants: 2,
  });
  return { url: env.LIVEKIT_URL!, token: await token.toJwt() };
}
