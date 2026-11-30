import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnalysisPage } from "@/app/reports/[reportId]/analysis/report-analysis";
import { ReportApiError } from "@/lib/api-client";
import { job, jobId, readyReport, reportFor, history, resultId } from "./analysis-fixtures";
import { deferred } from "./import-fixtures";
import type { AnalysisJob } from "@/lib/analysis-api";
vi.mock("@/lib/reports-api", async (original) => ({ ...await original<typeof import("@/lib/reports-api")>(), getReport: vi.fn() }));
vi.mock("@/lib/analysis-api", async (original) => ({ ...await original<typeof import("@/lib/analysis-api")>(), listAnalysisJobs: vi.fn(), getAnalysisJob: vi.fn(), createAnalysis: vi.fn(), retryAnalysis: vi.fn() }));
const api = await import("@/lib/analysis-api"), reports = await import("@/lib/reports-api");
const getReport = vi.mocked(reports.getReport), list = vi.mocked(api.listAnalysisJobs), detail = vi.mocked(api.getAnalysisJob), create = vi.mocked(api.createAnalysis), retry = vi.mocked(api.retryAnalysis);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
async function recovered() { await waitFor(() => expect(screen.queryByText("Recovering persisted analysis status…")).not.toBeInTheDocument()); }
async function flush() { await act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); }); }
function install(item: AnalysisJob | null) { getReport.mockResolvedValue(item ? reportFor(item) : readyReport); list.mockResolvedValue(item ? history(item) : history()); if (item) detail.mockResolvedValue(item); }
beforeEach(() => {
  getReport.mockReset(); list.mockReset(); detail.mockReset(); create.mockReset(); retry.mockReset(); install(null);
  let n = 0; vi.stubGlobal("crypto", { randomUUID: () => `analysis-command-${++n}` }); Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe("analysis recovery and explicit actions", () => {
  it("shows loading then no-job readiness without submitting, and provides review navigation", async () => {
    const pending = deferred<typeof readyReport>(); getReport.mockReturnValueOnce(pending.promise);
    render(<AnalysisPage reportId={readyReport.id} />); expect(screen.getByText("Recovering persisted analysis status…")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Analyze" })).toBeDisabled();
    await act(async () => pending.resolve(readyReport)); await recovered();
    expect(screen.getByText("No current analysis job")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Analyze" })).toBeEnabled(); expect(screen.getByRole("link", { name: "Review source data" })).toHaveAttribute("href", `/reports/${readyReport.id}/import`); expect(create).not.toHaveBeenCalled(); expect(retry).not.toHaveBeenCalled();
  });
  it.each(["created", "source_review", "unknown_stage"])("blocks %s/unconfirmed/text input", async (stage) => {
    getReport.mockResolvedValue({ ...readyReport, stage, current_dataset_id: null, current_metric_result_set_id: null }); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Analyze"); expect(create).not.toHaveBeenCalled(); expect(screen.getByText("Analysis blocked")).toBeInTheDocument();
  });
  it.each(["queued", "running", "failed", "succeeded"] as const)("restores %s on remount without mutation", async (state) => {
    install(job(state)); const first = render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(screen.getByText(state === "succeeded" ? "Completed" : state[0].toUpperCase() + state.slice(1), { exact: true })).toBeInTheDocument(); first.unmount(); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(create).not.toHaveBeenCalled(); expect(retry).not.toHaveBeenCalled(); expect(screen.getByText(/Attempt 1 of 3/)).toBeInTheDocument();
  });
  it("finds an older retried current job beyond page one through sequential candidate details", async () => {
    const historical = { ...job("succeeded"), id: readyReport.id, dataset_id: jobId }, current = job("failed", 2);
    getReport.mockResolvedValue(reportFor(current)); list.mockResolvedValueOnce({ ...history(historical), page: { limit: 25, has_more: true, next_cursor: "page+/2" } }).mockResolvedValueOnce(history(current)); detail.mockResolvedValueOnce(historical).mockResolvedValueOnce(current);
    render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(list.mock.calls).toEqual([[readyReport.id, undefined], [readyReport.id, "page+/2"]]); expect(screen.getByText("Failed", { exact: true })).toBeInTheDocument(); expect(screen.getByRole("complementary", { name: "Earlier analysis" })).toHaveTextContent("Completed"); expect(screen.getByRole("button", { name: "Retry analysis" })).toBeEnabled();
  });
  it("keeps unattached success historical but accepts attached completion after narrative-only revision", async () => {
    const succeeded = job("succeeded"); list.mockResolvedValue(history(succeeded)); detail.mockResolvedValue(succeeded);
    const view = render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(screen.getByText("Earlier analysis — Completed")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Analyze" })).toBeEnabled();
    getReport.mockResolvedValue({ ...reportFor(succeeded), active_draft: { ...readyReport.active_draft, revision: 4 } }); click("Refresh status"); await recovered(); expect(screen.getByText("Completed", { exact: true })).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Analyze" })).toBeDisabled(); view.unmount();
  });
  it("does not fabricate no-job readiness while the report is pending", async () => {
    getReport.mockResolvedValue({ ...readyReport, stage: "analysis_pending" }); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(screen.getByText("Reconciling current analysis status")).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Analyze" })).toBeDisabled();
  });
  it("detects repeated cursors and blocks mutations rather than silently truncating history", async () => {
    const old = { ...job(), dataset_id: readyReport.id }; detail.mockResolvedValue(old);
    list.mockResolvedValueOnce({ ...history(old), page: { limit: 25, has_more: true, next_cursor: "same" } }).mockResolvedValueOnce({ ...history({ ...old, id: readyReport.id }), page: { limit: 25, has_more: true, next_cursor: "same" } });
    render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(screen.getByText(/Status could not be refreshed/)).toBeInTheDocument(); expect(screen.getByRole("button", { name: "Analyze" })).toBeDisabled(); expect(list).toHaveBeenCalledTimes(2);
  });
  it("restarts recovery once on changing references then fails closed if instability continues", async () => {
    let n = 0; getReport.mockImplementation(async () => ({ ...readyReport, active_draft: { ...readyReport.active_draft, revision: ++n } }));
    render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(getReport).toHaveBeenCalledTimes(4); expect(screen.getByText(/Report changed; refresh status/)).toBeInTheDocument(); expect(create).not.toHaveBeenCalled();
  });
  it("recovers a stable second snapshot after one reference change", async () => {
    const next = { ...readyReport, active_draft: { ...readyReport.active_draft, revision: 2 } }; getReport.mockResolvedValueOnce(readyReport).mockResolvedValue(next);
    render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(getReport).toHaveBeenCalledTimes(4); expect(screen.getByRole("button", { name: "Analyze" })).toBeEnabled();
  });
  it("freezes Analyze, suppresses repeated clicks, and displays only returned persisted state", async () => {
    const pending = deferred<AnalysisJob>(); create.mockReturnValueOnce(pending.promise); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Analyze"); click("Analyze"); expect(create).toHaveBeenCalledTimes(1); expect(screen.getByText(/Submitting request/)).toBeInTheDocument(); expect(screen.queryByText("Queued", { exact: true })).not.toBeInTheDocument();
    install(job()); await act(async () => pending.resolve(job())); await recovered(); expect(screen.getByText("Queued", { exact: true })).toBeInTheDocument(); expect(create.mock.calls[0]).toEqual([readyReport.id, { expected_revision: 1, dataset_id: readyReport.current_dataset_id, metric_result_set_id: readyReport.current_metric_result_set_id }, "analysis-command-1"]);
  });
  it("reconciles a possibly committed lost create response without another mutation", async () => {
    create.mockImplementation(async () => { install(job()); throw new ReportApiError(0, "network_error", "secret", true); }); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Analyze"); await screen.findByText("Request recovered from persisted analysis status."); expect(create).toHaveBeenCalledTimes(1); expect(screen.queryByRole("button", { name: "Resend request" })).not.toBeInTheDocument();
  });
  it("resends the identical unresolved command/key and preserves distinction from job retry", async () => {
    create.mockRejectedValueOnce(new ReportApiError(0, "network_error", "lost", true)).mockImplementation(async () => { install(job()); return job(); }); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Analyze"); await screen.findByRole("button", { name: "Resend request" }); await recovered(); click("Resend request"); await recovered(); expect(create.mock.calls[1]).toEqual(create.mock.calls[0]); expect(retry).not.toHaveBeenCalled();
  });
  it("requires explicit leaving of an unresolved operation after input changes", async () => {
    create.mockImplementation(async () => { getReport.mockResolvedValue({ ...readyReport, active_draft: { ...readyReport.active_draft, revision: 2 } }); throw new ReportApiError(0, "network_error", "lost", true); }); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Analyze"); await screen.findByText(/Report input changed while/); await recovered(); expect(screen.getByRole("button", { name: "Resend request" })).toBeDisabled(); expect(screen.getByRole("button", { name: "Analyze" })).toBeDisabled(); click("Leave unresolved request"); await recovered(); expect(screen.getByRole("button", { name: "Analyze" })).toBeEnabled();
  });
  it("handles key conflict with refresh guidance and no replacement-key submission", async () => {
    create.mockRejectedValue(new ReportApiError(409, "idempotency_conflict", "raw provider", false)); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Analyze"); await screen.findByRole("alert"); expect(screen.getByRole("alert")).toHaveFocus(); expect(screen.getByRole("button", { name: "Analyze" })).toBeDisabled(); expect(screen.queryByRole("button", { name: "Resend request" })).not.toBeInTheDocument(); expect(create).toHaveBeenCalledTimes(1); expect(screen.queryByText("raw provider")).not.toBeInTheDocument();
  });
  it("retries the same eligible job once with observed attempt count and handles completed retry response", async () => {
    install(job("failed")); const pending = deferred<AnalysisJob>(); retry.mockReturnValueOnce(pending.promise); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Retry analysis"); click("Retry analysis"); expect(retry).toHaveBeenCalledTimes(1);
    install(job("succeeded", 2)); await act(async () => pending.resolve(job("succeeded", 2))); await recovered(); expect(screen.getByText("Completed", { exact: true })).toBeInTheDocument(); expect(retry.mock.calls[0]).toEqual([readyReport.id, jobId, { expected_attempt_count: 1 }, "analysis-command-1"]); expect(create).not.toHaveBeenCalled();
  });
  it.each(["provider_refusal", "invalid_structured_output", "stale_result", "exhausted", "changed_input"])("blocks %s retry without bypassing policy via Analyze", async (reason) => {
    const failed = { ...job("failed", reason === "exhausted" ? 3 : 1), failure: { code: reason, message: "<script>provider secret</script>", retryable: reason === "exhausted" || reason === "changed_input" } }; install(failed);
    if (reason === "changed_input") getReport.mockResolvedValue({ ...reportFor(failed), active_draft: { ...readyReport.active_draft, revision: 2 }, stage: "source_review" });
    render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Retry analysis"); expect(retry).not.toHaveBeenCalled(); expect(screen.getByRole("button", { name: "Analyze" })).toBeDisabled(); expect(document.querySelector("script")).toBeNull(); expect(screen.queryByText(/provider secret/)).not.toBeInTheDocument();
  });
  it.each(["revision_conflict", "job_not_retryable"])("recovers %s without automatically retrying", async (code) => {
    install(job("failed")); retry.mockRejectedValue(new ReportApiError(409, code, "raw", false)); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Retry analysis"); await screen.findByRole("alert"); await recovered(); expect(retry).toHaveBeenCalledTimes(1); expect(create).not.toHaveBeenCalled(); expect(screen.queryByText("raw")).not.toBeInTheDocument();
  });
  it("acknowledges a competing-tab retry that already advanced after response loss", async () => {
    install(job("failed")); retry.mockImplementation(async () => { install(job("failed", 2)); throw new ReportApiError(0, "network_error", "lost", true); }); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Retry analysis"); await screen.findByText("Request recovered from persisted analysis status."); expect(screen.getByText(/Attempt 2 of 3/)).toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Resend request" })).not.toBeInTheDocument();
  });
  it.each([401, 404])("clears protected status after %s and stops automatic reads", async (status) => {
    install(job("running")); render(<AnalysisPage reportId={readyReport.id} />); await recovered(); getReport.mockRejectedValue(new ReportApiError(status, "resource_not_found", "raw", false)); click("Refresh status"); await screen.findByText(status === 401 ? "Authentication required to view analysis." : "The requested report or analysis was not found."); expect(screen.queryByText(/Attempt 1 of 3/)).not.toBeInTheDocument(); const calls = getReport.mock.calls.length; fireEvent.focus(window); await flush(); expect(getReport).toHaveBeenCalledTimes(calls);
  });
});

describe("serialized polling and local state", () => {
  it("polls every two seconds through running/completion, stops at terminal and never steals focus or sibling edits", async () => {
    vi.useFakeTimers(); install(job()); render(<><input aria-label="Unsaved local note" defaultValue="Keep me" /><AnalysisPage reportId={readyReport.id} /></>); await flush(); const note = screen.getByLabelText("Unsaved local note"); fireEvent.change(note, { target: { value: "Still editing" } }); note.focus();
    detail.mockResolvedValue(job("running")); await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); expect(screen.getByText("Running", { exact: true })).toBeInTheDocument(); expect(note).toHaveFocus(); expect(note).toHaveValue("Still editing");
    install(job("succeeded")); await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush(); expect(screen.getByText("Completed", { exact: true })).toBeInTheDocument(); const calls = detail.mock.calls.length; await act(async () => { await vi.advanceTimersByTimeAsync(10000); }); expect(detail).toHaveBeenCalledTimes(calls); expect(note).toHaveFocus(); expect(note).toHaveValue("Still editing");
  });
  it("keeps reads non-overlapping and rejects same-attempt regression", async () => {
    vi.useFakeTimers(); install(job("running")); render(<AnalysisPage reportId={readyReport.id} />); await flush(); const pending = deferred<AnalysisJob>(); detail.mockReturnValueOnce(pending.promise); const calls = detail.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); }); expect(detail).toHaveBeenCalledTimes(calls + 1); await act(async () => pending.resolve(job("queued"))); expect(screen.getByText("Running", { exact: true })).toBeInTheDocument();
  });
  it("retains last known status after read failure, stops polling and offers explicit recovery", async () => {
    vi.useFakeTimers(); install(job("running")); render(<AnalysisPage reportId={readyReport.id} />); await flush(); detail.mockRejectedValueOnce(new Error("private source")); await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); expect(screen.getByText(/Last known: Running/)).toBeInTheDocument(); expect(screen.queryByText("Failed", { exact: true })).not.toBeInTheDocument(); const calls = detail.mock.calls.length; await act(async () => { await vi.advanceTimersByTimeAsync(10000); }); expect(detail).toHaveBeenCalledTimes(calls); click("Refresh status"); await flush(); expect(screen.queryByText(/Last known/)).not.toBeInTheDocument(); expect(create).not.toHaveBeenCalled();
  });
  it("pauses in hidden tabs and recovers on visibility/focus return", async () => {
    vi.useFakeTimers(); install(job()); render(<AnalysisPage reportId={readyReport.id} />); await flush(); Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" }); fireEvent(document, new Event("visibilitychange")); const calls = detail.mock.calls.length; await act(async () => { await vi.advanceTimersByTimeAsync(10000); }); expect(detail).toHaveBeenCalledTimes(calls);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" }); install(job("running")); fireEvent(document, new Event("visibilitychange")); await flush(); expect(screen.getByText("Running", { exact: true })).toBeInTheDocument(); fireEvent.focus(window); await flush(); expect(detail.mock.calls.length).toBeGreaterThan(calls);
  });
  it("discards a late read when a retry starts and does not regress the newer attempt", async () => {
    vi.useFakeTimers(); install(job("running")); render(<AnalysisPage reportId={readyReport.id} />); await flush(); const pending = deferred<AnalysisJob>(); detail.mockReturnValueOnce(pending.promise); await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    install(job("failed")); click("Refresh status"); await act(async () => pending.resolve(job("running"))); await flush(); retry.mockImplementation(async () => { install(job("queued", 2)); return job("queued", 2); }); click("Retry analysis"); await flush(); expect(screen.getByText(/Attempt 2 of 3/)).toBeInTheDocument(); expect(screen.getByText("Queued", { exact: true })).toBeInTheDocument();
  });
  it("retires pending reads on report switch and unmount", async () => {
    vi.useFakeTimers(); install(job()); const view = render(<AnalysisPage reportId={readyReport.id} />); await flush(); const pending = deferred<AnalysisJob>(); detail.mockReturnValueOnce(pending.promise); await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    const newId = jobId; getReport.mockResolvedValue({ ...readyReport, id: newId, name: "Other report" }); list.mockResolvedValue(history()); view.rerender(<AnalysisPage reportId={newId} />); await flush(); await act(async () => pending.resolve(job("succeeded"))); expect(screen.getByRole("heading", { name: "Other report" })).toBeInTheDocument(); expect(screen.queryByText("Completed", { exact: true })).not.toBeInTheDocument(); view.unmount(); const calls = detail.mock.calls.length; await act(async () => { await vi.advanceTimersByTimeAsync(10000); }); expect(detail).toHaveBeenCalledTimes(calls);
  });
});


it("preserves an already attached result reference while showing a newer failure", async () => {
  install(job("failed")); getReport.mockResolvedValue({ ...reportFor(job("failed")), current_analysis_result_id: resultId });
  render(<AnalysisPage reportId={readyReport.id} />); await recovered(); expect(screen.getByText(/The report retains its attached analysis result/)).toBeInTheDocument(); expect(screen.getByText("Failed", { exact: true })).toBeInTheDocument(); expect(create).not.toHaveBeenCalled();
});
it("reuses the same unresolved retry command and key when no next attempt was persisted", async () => {
  install(job("failed")); retry.mockRejectedValueOnce(new ReportApiError(0, "network_error", "lost", true)).mockImplementation(async () => { install(job("queued", 2)); return job("queued", 2); });
  render(<AnalysisPage reportId={readyReport.id} />); await recovered(); click("Retry analysis"); await screen.findByRole("button", { name: "Resend request" }); await recovered(); click("Resend request"); await recovered(); expect(retry.mock.calls[1]).toEqual(retry.mock.calls[0]); expect(create).not.toHaveBeenCalled();
});
it("keeps current failed status and sibling edits through terminal polling", async () => {
  vi.useFakeTimers(); install(job("running")); render(<><input aria-label="Local draft note" defaultValue="Draft text" /><AnalysisPage reportId={readyReport.id} /></>); await flush(); const note = screen.getByLabelText("Local draft note"); note.focus(); install(job("failed")); await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush(); expect(screen.getByText("Failed", { exact: true })).toBeInTheDocument(); expect(note).toHaveValue("Draft text"); expect(note).toHaveFocus();
});
