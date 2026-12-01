import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  testIgnore: "authentication.spec.ts",
  timeout: 60000,
  expect: { timeout: 15000 },
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "/tmp/mkt-gh25-browser-results",
  use: { baseURL: "http://127.0.0.1:3025", viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", trace: "off" },
  webServer: [
    { command: "cd ../backend && .venv/bin/python -m tests.browser.editor_server", url: "http://127.0.0.1:8025/health/live", reuseExistingServer: false, timeout: 30000 },
    { command: "npm run dev -- --hostname 127.0.0.1 --port 3025", url: "http://127.0.0.1:3025", env: { MRA_BROWSER_TEST_OUTPUT_DIR: "workflow", NEXT_PUBLIC_API_BASE_URL: "http://127.0.0.1:8025" }, reuseExistingServer: false, timeout: 60000 },
  ],
});
