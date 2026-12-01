import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser", testMatch: "authentication.spec.ts", timeout: 60000,
  expect: { timeout: 15000 }, workers: 1, retries: 0, reporter: "list",
  outputDir: "/tmp/mkt-auth-browser-results",
  use: { baseURL: "http://127.0.0.1:3031", viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", trace: "off" },
  webServer: [
    { command: "cd ../backend && .venv/bin/python -m tests.browser.auth_server", url: "http://127.0.0.1:8031/health/live", reuseExistingServer: false, timeout: 30000 },
    { command: "npm run dev -- --hostname 127.0.0.1 --port 3031", url: "http://127.0.0.1:3031/login", env: { MRA_BROWSER_TEST_OUTPUT_DIR: "auth", NEXT_PUBLIC_API_BASE_URL: "http://127.0.0.1:8031" }, reuseExistingServer: false, timeout: 60000 },
  ],
});
