import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    {
      name: "version-offline-shell",
      generateBundle(_options, bundle) {
        const hash = createHash("sha256");
        for (const [name, output] of Object.entries(bundle).sort(([a], [b]) =>
          a.localeCompare(b),
        )) {
          hash.update(name);
          hash.update(output.type === "chunk" ? output.code : output.source);
        }
        const version = hash.digest("hex").slice(0, 12);
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source: readFileSync("public/sw.js", "utf8").replace(
            "__BUILD_ID__",
            version,
          ),
        });
      },
    },
  ],
  server: {
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.local/**", "**/voice-runtime/**", "**/scripts/**", "**/server/**"],
    },
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": `http://127.0.0.1:${process.env.PORT || loadEnv(mode, process.cwd(), "PORT").PORT || "8787"}`,
    },
  },
  test: { include: ["tests/**/*.test.ts"] },
}));
