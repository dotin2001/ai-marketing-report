import { expect, type BrowserContext, type Page, type APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import path from "node:path";
export const baseURL = "http://127.0.0.1:3025";
export const csv = "date,campaign_name,currency,impressions,clicks,spend,leads\n2026-01-01,A,USD,10,1,0.10,0\n2026-01-02,B,USD,100,1,0.20,0\n";
export type Report = { id: string; current_dataset_id: string; active_draft: { id: string; revision: number } };
export async function owner(context: BrowserContext, value = "owner") { await context.addCookies([{ name: "editor_owner", value, url: baseURL, httpOnly: true, sameSite: "Lax" }]); }
export async function api(request: APIRequestContext, method: string, url: string, data?: unknown) {
  const response = await request.fetch(`/api/v1${url}`, { method, data, headers: { "Idempotency-Key": crypto.randomUUID() } });
  expect(response.ok(), `${method} ${url}: ${response.status()}`).toBeTruthy(); return (await response.json()).data;
}
export async function read(request: APIRequestContext, reportId: string): Promise<Report> { return api(request, "GET", `/reports/${reportId}`); }
export async function importCSV(request: APIRequestContext, reportId: string, content = csv) {
  const uploaded = await request.post(`/api/v1/reports/${reportId}/sources/csv`, { multipart: { file: { name: "fixture.csv", mimeType: "text/csv", buffer: Buffer.from(content) } }, headers: { "Idempotency-Key": crypto.randomUUID() } }); expect(uploaded.ok()).toBeTruthy();
  const source = (await uploaded.json()).data;
  const fields = content.split("\n")[0].split(",");
  const config = await api(request, "PUT", `/reports/${reportId}/sources/${source.id}/import-configuration`, { expected_revision: 0, normalization_policy_version: "normalize-v1", date_format: null, mappings: fields.map((canonical_field, source_column_ordinal) => ({ canonical_field, source_column_ordinal })) });
  const validation = await api(request, "POST", `/reports/${reportId}/sources/${source.id}/import-configuration/validate`, { expected_revision: config.revision });
  await api(request, "POST", `/reports/${reportId}/sources/${source.id}/import-configuration/confirm`, { expected_revision: config.revision, validation_id: validation.id, acknowledged_warning_ids: validation.issues.filter((v: { severity: string }) => v.severity === "warning").map((v: { id: string }) => v.id) });
}
export async function create(request: APIRequestContext, content = csv, analyze = true, name = "Browser report"): Promise<Report> {
  const report = await api(request, "POST", "/reports", { name, period: { start_date: "2026-01-01", end_date: "2026-01-31" }, objectives: ["Explain performance"] }); await importCSV(request, report.id, content);
  if (analyze) { const current = await read(request, report.id); const job = await api(request, "POST", `/reports/${report.id}/analysis-jobs`, { expected_revision: current.active_draft.revision }); await expect.poll(async () => (await api(request, "GET", `/reports/${report.id}/analysis-jobs/${job.id}`)).state).toBe("succeeded"); }
  return read(request, report.id);
}
export function counts(reportId: string) { return JSON.parse(execFileSync(path.resolve("../backend/.venv/bin/python"), ["-m", "tests.browser.editor_server", "--counts", reportId], { cwd: path.resolve("../backend"), env: process.env, encoding: "utf8" })); }
export async function metrics(request: APIRequestContext, r: Report) { const response = await request.get(`/api/v1/reports/${r.id}/datasets/${r.current_dataset_id}/metrics`); expect(response.ok()).toBeTruthy(); return response.json(); }
export async function openEditor(page: Page, r: Report) { await page.goto(`/reports/${r.id}/edit`); await expect(page.getByRole("button", { name: "Refresh saved draft" })).toBeEnabled(); await expect(page.getByRole("heading", { level: 1 })).toHaveText(/report/i); }
export const limitation = (page: Page) => page.getByRole("region", { name: "Draft limitations", exact: true }).getByRole("textbox");
export async function addLimitation(page: Page, text: string) { await page.getByRole("button", { name: "Add limitation", exact: true }).click(); await limitation(page).fill(text); }
export async function saved(page: Page) { await expect(page.getByRole("button", { name: "Save draft", exact: true })).toBeDisabled(); await expect(page.getByRole("status").first()).toHaveText("Saved"); }

