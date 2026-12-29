import { defineConfig } from "@playwright/test";

// This container runs as uid 0, where Chromium's own sandbox cannot start, so
// the suite says so explicitly rather than having the adapter fall back
// silently. A deployed image runs as an unprivileged user with the sandbox on.
process.env["SHIPCHECK_ALLOW_UNSANDBOXED"] ??= "true";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  use: {
    baseURL: "http://127.0.0.1:4319",
    // The plan requires the user's installed Chrome, not a downloaded browser.
    channel: process.env["SHIPCHECK_BROWSER_CHANNEL"] ?? "chrome",
    viewport: { width: 1440, height: 900 },
  },
  webServer: [
    {
      command: "npx vite preview --host 127.0.0.1 --port 4319 --strictPort",
      cwd: "./apps/web",
      url: "http://127.0.0.1:4319",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // Sites B to F: a dollar shop, a euro shop, a client-rendered shop, a
      // library and a page with nothing to act on. One origin, five pages.
      command: "node tests/fixtures/serve-sites.mjs",
      url: "http://127.0.0.1:4326/info",
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      // A second storefront on its own origin, built differently on purpose.
      command: "node tests/fixtures/serve-alt-shop.mjs",
      url: "http://127.0.0.1:4325",
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
