import { randomInt, timingSafeEqual } from "node:crypto";

export interface OtpProvider {
  mode: "sms" | "demo";
  start(phone: string): Promise<string>;
  check(reference: string, code: string): Promise<boolean>;
}

/** Local-only adapter. The code goes to the backend terminal, never the browser. */
export function demoOtp(log = console.info): OtpProvider {
  return {
    mode: "demo",
    async start() {
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      log(`[Sakshi local OTP demo] Code: ${code}`);
      return code;
    },
    async check(reference, code) {
      return timingSafeEqual(Buffer.from(reference), Buffer.from(code));
    },
  };
}

export function configuredOtp(env: NodeJS.ProcessEnv): OtpProvider | undefined {
  if (env.AUTH_PROVIDER === "demo" && env.NODE_ENV === "development")
    return demoOtp();
  if (env.AUTH_PROVIDER !== "twilio") return;
  const { TWILIO_VERIFY_SERVICE_SID: service, TWILIO_API_KEY: key,
    TWILIO_API_SECRET: secret } = env;
  if (!service || !/^VA[0-9a-f]{32}$/i.test(service) || !key || !secret)
    return;

  async function post(endpoint: string, fields: Record<string, string>) {
    return fetch(`https://verify.twilio.com/v2/Services/${service}/${endpoint}`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + Buffer.from(`${key}:${secret}`).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
  }
  return {
    mode: "sms",
    async start(phone) {
      const response = await post("Verifications", { To: phone, Channel: "sms" });
      if (!response.ok) throw new Error("OTP request failed");
      const result = await response.json();
      if (result.status !== "pending" || !/^VE[0-9a-f]{32}$/i.test(result.sid))
        throw new Error("OTP response invalid");
      return result.sid;
    },
    async check(reference, code) {
      const response = await post("VerificationCheck", {
        VerificationSid: reference,
        Code: code,
      });
      if (response.status === 404) return false;
      if (!response.ok) throw new Error("OTP verification failed");
      return (await response.json()).status === "approved";
    },
  };
}
