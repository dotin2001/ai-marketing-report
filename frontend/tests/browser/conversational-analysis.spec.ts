import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { api, counts, importCSV, owner, read, type Report } from "./editor-helpers";

const csv = "date,campaign_name,currency,impressions,clicks,spend\n2026-01-05,Alpha,USD,10,1,0.10\n2026-01-12,Beta,USD,100,1,0.20\n";
async function seed(request: APIRequestContext, objectives = ["Explain performance"], name = "Conversation report"): Promise<Report> {
  const report = await api(request, "POST", "/reports", { name, objectives, period: { start_date: "2026-01-01", end_date: "2026-01-31" } }) as Report;
  await importCSV(request, report.id, csv);
  return read(request, report.id);
}
async function open(page: Page, report: Report) { await page.goto(`/reports/${report.id}/analysis`); await expect(page.getByRole("button", { name: "Analyze selected objective" })).toBeEnabled(); }
async function completed(page: Page, total = 1) { await expect(page.getByRole("region", { name: "Conversation results", exact: true })).toHaveCount(total); await expect(page.getByLabel("Follow-up analysis request")).toBeEnabled(); }

test("direct results, selected campaigns and weekly follow-up retain numerical provenance and reopen without writes", async ({ page, context }) => {
  await owner(context);
  const report = await seed(context.request), errors: string[] = [], writes: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error" && !message.location().url.endsWith("favicon.ico")) errors.push(message.text()); });
  page.on("request", request => { if (request.method() === "POST") writes.push(new URL(request.url()).pathname); });
  await open(page, report); await expect(page).toHaveTitle("AI Marketing Report Assistant");
  expect(writes).toEqual([]); await page.getByRole("button", { name: "Analyze selected objective" }).click();
  await completed(page); await expect(page.getByRole("heading", { name: "Clarify this request" })).toHaveCount(0);
  await expect(page.getByRole("cell", { name: /1\.818181818181.* percent/ })).toBeVisible();
  const composer = page.getByLabel("Follow-up analysis request");
  await composer.fill("Compare Alpha and Beta"); await page.getByRole("button", { name: "Send follow-up", exact: true }).click(); await completed(page, 2);
  await composer.fill("Compare these campaigns by week"); await page.getByRole("button", { name: "Send follow-up", exact: true }).click(); await completed(page, 3);
  await expect(page.getByText("Partial week", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Unavailable: no matching rows", exact: true }).first()).toBeVisible();
  expect(counts(report.id)).toMatchObject({ conversation_turns: 3, conversation_results: 3, conversation_messages: 6, analysis_results: 0, versions: 0, exports: 0, drafts: 1 });
  const posted = writes.length; await page.reload(); await completed(page, 3); expect(writes).toHaveLength(posted);
  await composer.fill("Unsent weekly question"); await page.getByRole("button", { name: "Refresh conversation" }).click(); await expect(page.getByRole("button", { name: "Refresh conversation" })).toBeEnabled(); await expect(composer).toHaveValue("Unsent weekly question");
  await page.evaluate(() => scrollTo(0, 0)); await expect(page.locator("[data-nextjs-dialog-overlay]")).toHaveCount(0);
  await page.screenshot({ path: "/tmp/mra-conversation-desktop-viewport.png" });
  await page.screenshot({ path: "/tmp/mra-conversation-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => scrollTo(0, 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "/tmp/mra-conversation-mobile.png", fullPage: true });
  expect(errors).toEqual([]);
});

test("complete objective selection and keyboard clarification resume the same turn", async ({ page, context }) => {
  await owner(context); const objective = "Compare these two campaigns\r\nfor chiến dịch";
  const report = await seed(context.request, ["Another complete objective", objective]);
  const requests: { request?: string }[] = []; page.on("request", request => { if (request.method() === "POST" && request.url().endsWith("/conversation/turns")) requests.push(request.postDataJSON()); });
  await page.goto(`/reports/${report.id}/analysis`);
  await expect(page.getByRole("button", { name: "Analyze selected objective" })).toBeDisabled();
  await page.getByLabel("Choose one complete objective").selectOption("1");
  await page.getByRole("button", { name: "Analyze selected objective" }).focus(); await page.keyboard.press("Enter");
  const heading = page.getByRole("heading", { name: "Clarify this request" }); await expect(heading).toBeVisible(); await expect(heading).toBeFocused();
  expect(requests[0].request).toBe(objective);
  await page.getByRole("checkbox", { name: "Alpha", exact: true }).focus(); await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Submit all answers" })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Beta", exact: true }).focus(); await page.keyboard.press("Space");
  await page.getByRole("button", { name: "Submit all answers" }).focus(); await page.keyboard.press("Enter");
  await completed(page);
  const messages = await api(context.request, "GET", `/reports/${report.id}/conversation/messages`);
  expect(messages.map((message: { kind: string }) => message.kind)).toEqual(["request", "question", "answer", "result"]);
  expect(new Set(messages.map((message: { turn_id: string }) => message.turn_id)).size).toBe(1);
  const turn = await api(context.request, "GET", `/reports/${report.id}/conversation/turns/${messages[0].turn_id}`);
  expect(turn.steps).toHaveLength(2); expect(turn.steps[1].result.plan.measures).toEqual(["ctr"]);
  expect(counts(report.id)).toMatchObject({ conversation_turns: 1, conversation_results: 1, versions: 0, exports: 0 });
});

for (const [objective, expected] of [["Calculate ROAS", "unsupported"], ["Analyze CPL", "missing"]] as const) test(`${expected} metrics are explained without invented values`, async ({ page, context }) => {
  await owner(context); const report = await seed(context.request, [objective]); await open(page, report);
  await page.getByRole("button", { name: "Analyze selected objective" }).click(); await completed(page);
  await expect(page.getByText(/Available alternatives:/)).toBeVisible();
  if (expected === "unsupported") { await expect(page.getByText("Unsupported analysis", { exact: true })).toBeVisible(); await expect(page.getByText(/Available alternatives:/)).toBeVisible(); }
  else { await expect(page.getByText(/cpl: missing input; required inputs: leads/)).toBeVisible(); await expect(page.getByRole("cell", { name: "Unavailable: missing input", exact: true })).toBeVisible(); await expect(page.getByText("hypothesis", { exact: true })).toBeVisible(); }
  expect(counts(report.id)).toMatchObject({ conversation_results: 1, analysis_results: 0, versions: 0, exports: 0 });
});

test("same-report replacement blocks unconfirmed data and preserves historical results", async ({ page, context }) => {
  await owner(context); const report = await seed(context.request, ["Explain performance"], "Conversation replacement"); await open(page, report);
  await page.getByRole("button", { name: "Analyze selected objective" }).click(); await completed(page);
  const history = await api(context.request, "GET", `/reports/${report.id}/conversation/messages`), turnId = history[0].turn_id;
  const original = await api(context.request, "GET", `/reports/${report.id}/conversation/turns/${turnId}`);
  await page.getByRole("link", { name: "Replace CSV", exact: true }).click();
  await page.getByLabel("CSV file", { exact: true }).setInputFiles({ name: "invalid.csv", mimeType: "text/csv", buffer: Buffer.from(csv.replace(",10,1,0.10", ",10,-1,0.10")) });
  await page.getByRole("button", { name: "Attach CSV", exact: true }).click();
  await page.getByRole("button", { name: "Save mapping", exact: true }).click(); await page.getByRole("button", { name: "Validate data", exact: true }).click();
  await expect(page.getByRole("button", { name: "Confirm reviewed data", exact: true })).toBeDisabled();
  expect((await api(context.request, "GET", `/reports/${report.id}/conversation`)).readiness).toBe("needs_data_review");
  expect(counts(report.id).conversation_turns).toBe(1);
  const replacement = "date,campaign_name,currency,impressions,clicks,spend\n2026-01-05,Gamma,USD,20,1,0.40\n";
  await page.getByLabel("CSV file", { exact: true }).setInputFiles({ name: "replacement.csv", mimeType: "text/csv", buffer: Buffer.from(replacement) });
  await page.getByRole("button", { name: "Attach CSV", exact: true }).click(); await page.getByRole("button", { name: "Save mapping", exact: true }).click(); await page.getByRole("button", { name: "Validate data", exact: true }).click(); await page.getByRole("button", { name: "Confirm reviewed data", exact: true }).click();
  await page.getByRole("link", { name: "Return to conversation", exact: true }).click();
  const continueButton = page.getByRole("button", { name: "Continue request with this dataset" }); await expect(continueButton).toBeEnabled();
  expect(counts(report.id).conversation_turns).toBe(1); await continueButton.click(); await completed(page, 2);
  await expect(page.getByText(/Historical dataset:/).first()).toBeVisible(); await expect(page.getByRole("cell", { name: "5 percent", exact: true })).toBeVisible();
  const unchanged = await api(context.request, "GET", `/reports/${report.id}/conversation/turns/${turnId}`); expect(unchanged.steps[0].result).toEqual(original.steps[0].result);
  expect(counts(report.id)).toMatchObject({ sources: 3, conversation_turns: 2, conversation_results: 2, versions: 0, exports: 0, drafts: 1 });
});

test("lost response and explicit failed-job retry keep one turn and result", async ({ page, context }) => {
  await owner(context); const report = await seed(context.request, ["Explain performance"], "[fail-first-conversation] retry");
  const sends: { key: string | undefined; body: string | null }[] = []; let lose = true;
  await page.route("**/conversation/turns", async route => { sends.push({ key: route.request().headers()["idempotency-key"], body: route.request().postData() }); if (lose) { lose = false; await route.fetch(); await route.abort("failed"); } else await route.continue(); });
  await open(page, report); await page.getByRole("button", { name: "Analyze selected objective" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "send outcome is uncertain" })).toBeVisible();
  await page.getByRole("button", { name: "Refresh conversation" }).click(); await expect(page.getByRole("button", { name: "Resend original conversation request" })).toBeEnabled();
  await page.getByRole("button", { name: "Resend original conversation request" }).click();
  const retry = page.getByRole("button", { name: "Retry conversation analysis", exact: true }); await expect(retry).toBeEnabled(); await retry.click(); await completed(page);
  expect(sends).toHaveLength(2); expect(sends[1]).toEqual(sends[0]);
  expect(counts(report.id)).toMatchObject({ conversation_turns: 1, conversation_results: 1, conversation_messages: 2, analysis_results: 0, versions: 0, exports: 0 });
});

test("a stale second-tab answer adds no partial answer or new job", async ({ page, context }) => {
  await owner(context); const report = await seed(context.request, ["Compare these two campaigns"]); await open(page, report);
  await page.getByRole("button", { name: "Analyze selected objective" }).click(); await expect(page.getByRole("heading", { name: "Clarify this request" })).toBeVisible();
  await page.getByRole("checkbox", { name: "Alpha", exact: true }).check(); await page.getByRole("checkbox", { name: "Beta", exact: true }).check();
  const state = await api(context.request, "GET", `/reports/${report.id}/conversation`);
  await api(context.request, "POST", `/reports/${report.id}/conversation/turns/${state.active_turn.id}/abandon`, { expected_conversation_revision: state.revision, expected_turn_revision: state.active_turn.revision });
  await page.getByRole("button", { name: "Submit all answers" }).click(); await expect(page.getByRole("alert").filter({ hasText: "conversation or confirmed data changed" })).toBeVisible();
  const unchanged = await api(context.request, "GET", `/reports/${report.id}/conversation/turns/${state.active_turn.id}`); expect(unchanged.status).toBe("abandoned"); expect(unchanged.steps).toHaveLength(1); expect(unchanged.steps[0].answers).toEqual([]);
  expect(counts(report.id)).toMatchObject({ conversation_turns: 1, conversation_results: 0, conversation_messages: 3 });
});
