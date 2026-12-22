import { defineConfig } from "@cloudflare/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "hrw",
    compatibilityDate: "2026-12-22",
    entrypoint,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/cloud/*"],
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
  },
});
