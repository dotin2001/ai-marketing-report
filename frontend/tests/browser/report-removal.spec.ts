import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { owner, api, create, read, baseURL } from "./editor-helpers";

function retained(reportId: string) {
  return JSON.parse(execFileSync(path.resolve("../backend/.venv/bin/python"), ["-m", "tests.browser.editor_server", "--retained", reportId], { cwd: path.resolve("../backend"), env: process.env, encoding: "utf8" }));
}

test.beforeEach(async ({ context }) => { await owner(context); });

test("keyboard cancel/confirmation, reload, owner isolation and retained historical PDF", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const report = await create(context.request, undefined, true, "Remove with retained history");
  const version = await api(context.request, "POST", `/reports/${report.id}/versions`, { expected_draft_id: report.active_draft.id, expected_draft_revision: report.active_draft.revision });
  const exported = await api(context.request, "POST", `/reports/${report.id}/versions/${version.id}/pdf-exports`, { template_version: "report-v1" });
  await expect.poll(async () => (await api(context.request, "GET", `/reports/${report.id}/versions/${version.id}/pdf-exports/${exported.id}`)).state).toBe("succeeded");
  const download = `/api/v1/reports/${report.id}/versions/${version.id}/pdf-exports/${exported.id}/download`;
  expect((await context.request.get(download)).status()).toBe(200);
  const before = retained(report.id);
  await page.goto(`/?created=${report.id}`);
  await expect(page).toHaveTitle(/Marketing Report/);
  await expect(page.getByRole("heading", { name: "Your reports" })).toBeVisible();
  const trigger = page.getByRole("button", { name: `Remove report ${"Remove with retained history"}`, exact: true });
  await trigger.focus(); await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Remove report “Remove with retained history”?" });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  const confirm = dialog.getByRole("button", { name: "Remove report", exact: true });
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Shift+Tab"); await expect(confirm).toBeFocused();
  await page.keyboard.press("Tab"); await expect(cancel).toBeFocused();
  await page.screenshot({ path: "/tmp/report-removal-desktop.png" });
  await page.keyboard.press("Escape"); await expect(dialog).not.toBeVisible(); await expect(trigger).toBeFocused();
  expect((await context.request.get(`/api/v1/reports/${report.id}`)).status()).toBe(200);
  await trigger.click(); await cancel.click(); await expect(trigger).toBeFocused();
  await trigger.click(); await confirm.focus(); await page.keyboard.press("Enter");
  await expect(dialog).not.toBeVisible(); await expect(trigger).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /removed from your workspace/ })).toBeVisible();
  await page.reload(); await expect(trigger).toHaveCount(0);
  for (const url of [`/api/v1/reports/${report.id}`, `/api/v1/reports/${report.id}/versions/${version.id}`, download]) {
    expect((await context.request.get(url)).status()).toBe(404);
  }
  await page.goto(`/reports/${report.id}/edit`); await expect(page.getByRole("heading", { name: "Report not found" })).toBeVisible();
  await owner(context, "foreign");
  expect((await context.request.delete(`/api/v1/reports/${report.id}`, { headers: { "Idempotency-Key": crypto.randomUUID() } })).status()).toBe(404);
  await page.goto(`/reports/${report.id}/versions/${version.id}`); await expect(page.getByText(/not found/i).first()).toBeVisible();
  expect(retained(report.id)).toEqual(before);
  expect(errors).toEqual([]);
});

test("lost response keeps intent visible and requires explicit same-key retry", async ({ page, context }) => {
  const report = await create(context.request, undefined, false, "Uncertain removal");
  const keys: string[] = [];
  let loseResponse = true;
  await page.route(`**/api/v1/reports/${report.id}`, async route => {
    if (route.request().method() !== "DELETE") return route.continue();
    keys.push(route.request().headers()["idempotency-key"]);
    if (loseResponse) { loseResponse = false; await route.fetch(); await route.abort("failed"); }
    else await route.continue();
  });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Remove report Uncertain removal", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Remove report", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Removal outcome is uncertain");
  expect(keys).toHaveLength(1);
  await expect(trigger).toBeAttached();
  await dialog.getByRole("button", { name: "Retry removal", exact: true }).click();
  await expect(dialog).not.toBeVisible(); await expect(trigger).toHaveCount(0);
  expect(keys).toHaveLength(2); expect(keys[1]).toBe(keys[0]);
  await page.reload(); expect(keys).toHaveLength(2);
});

test("active work conflict keeps the report available and explains waiting", async ({ page, context }) => {
  const report = await create(context.request, undefined, false, "[hold-analysis] Removal blocker");
  const current = await read(context.request, report.id);
  await api(context.request, "POST", `/reports/${report.id}/analysis-jobs`, { expected_revision: current.active_draft.revision });
  await page.goto("/");
  await page.getByRole("button", { name: "Remove report [hold-analysis] Removal blocker", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Remove report", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Wait for analysis and PDF jobs");
  await expect(dialog.getByRole("button", { name: "Retry removal" })).toBeEnabled();
  expect((await context.request.get(`/api/v1/reports/${report.id}`)).status()).toBe(200);
});

test("mobile last-report removal shows empty workspace and survives reload", async ({ page, context }) => {
  // The foreign fixture owner has no reports from the preceding owner scenarios.
  await owner(context, "foreign");
  const report = await api(context.request, "POST", "/reports", { name: "Last mobile report", period: { start_date: "2026-01-01", end_date: "2026-01-31" }, objectives: ["Explain performance"] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Remove report Last mobile report", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/report-removal-mobile.png" });
  await dialog.getByRole("button", { name: "Remove report", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No reports yet" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your reports" })).toBeFocused();
  await page.reload(); await expect(page.getByRole("heading", { name: "No reports yet" })).toBeVisible();
  expect((await context.request.get(`/api/v1/reports/${report.id}`)).status()).toBe(404);
  expect(page.url()).toBe(`${baseURL}/`);
});
