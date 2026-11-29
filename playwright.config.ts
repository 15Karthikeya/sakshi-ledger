import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 30000,
  expect: { timeout: 7000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:8790",
    viewport: { width: 390, height: 844 },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node dist-server/server/index.js",
    url: "http://127.0.0.1:8790",
    env: {
      PORT: "8790",
      SARVAM_API_KEY: "",
      LLM_API_KEY: "",
      LIVEKIT_API_SECRET: "",
    },
    reuseExistingServer: false,
  },
});
