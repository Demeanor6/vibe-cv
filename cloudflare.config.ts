import { defineConfig } from "@cloudflare/config";

export default defineConfig({
  worker: {
    name: "hrw",
    compatibilityDate: "2026-12-16",
    assets: {
      notFoundHandling: "single-page-application",
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
  },
});
