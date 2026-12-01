import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analysisError, createAnalysis, getAnalysisJob, listAnalysisJobs, parseAnalysisJob, retryAnalysis } from "@/lib/analysis-api";
import { ReportApiError, errorFromResponse } from "@/lib/api-client";
import { job, jobId, readyReport, history } from "./analysis-fixtures";
const fetcher = vi.fn();
const reportId = readyReport.id, base = `/api/v1/reports/${reportId}/analysis-jobs`;
const respond = (data: unknown, status = 200) => fetcher.mockResolvedValueOnce(new Response(JSON.stringify(data), { status }));
beforeEach(() => { fetcher.mockReset(); vi.stubGlobal("fetch", fetcher); });
afterEach(() => vi.unstubAllGlobals());
describe("analysis status API", () => {
  it("uses canonical paths, pagination encoding and immutable command/key payloads", async () => {
    respond(history(job())); await listAnalysisJobs(reportId, "cursor+/="); expect(fetcher.mock.calls[0][0]).toBe(`${base}?limit=25&cursor=cursor%2B%2F%3D`);
    respond({ data: job() }); await getAnalysisJob(reportId, jobId); expect(fetcher.mock.calls[1][0]).toBe(`${base}/${jobId}`);
    const create = { expected_revision: 1, dataset_id: readyReport.current_dataset_id!, metric_result_set_id: readyReport.current_metric_result_set_id! };
    respond({ data: job() }, 202); await createAnalysis(reportId, create, "create-key"); expect(fetcher.mock.calls[2]).toEqual([base, expect.objectContaining({ method: "POST", credentials: "same-origin", body: JSON.stringify(create), headers: expect.any(Headers) })]);
    expect(fetcher.mock.calls[2][1].headers.get("Idempotency-Key")).toBe("create-key");
    expect(fetcher.mock.calls[2][1].headers.get("Content-Type")).toBe("application/json");
    expect(fetcher.mock.calls[2][1].headers.get("X-CSRF-Token")).toBe("c".repeat(43));
    for (let i = 0; i < 2; i++) { respond({ data: job("queued", 2) }, 202); await retryAnalysis(reportId, jobId, { expected_attempt_count: 1 }, "retry-key"); }
    expect(fetcher.mock.calls[3]).toEqual(fetcher.mock.calls[4]); expect(fetcher.mock.calls[3][0]).toBe(`${base}/${jobId}/retry`); expect(fetcher.mock.calls[3][1].body).toBe('{"expected_attempt_count":1}');
  });
  it.each(["queued", "running", "failed", "succeeded"] as const)("parses persisted %s and discards narrative/provider fields", (state) => {
    const detail = job(state), result = state === "succeeded" ? { id: detail.result_id, summary: [{ content: "provider-secret<script>" }] } : null;
    const parsed = parseAnalysisJob({ ...detail, result, provider: "credential", extra: 42 }, reportId, jobId);
    expect(parsed.state).toBe(state); expect(JSON.stringify(parsed)).not.toContain("secret"); expect(parsed).not.toHaveProperty("result"); expect(parsed).not.toHaveProperty("provider");
  });
  it("renders only allowlisted local failure copy and keeps public job retryability independent", () => {
    const parsed = parseAnalysisJob({ ...job("failed"), failure: { code: "<script>secret</script>", message: "raw provider credential", retryable: true } }, reportId);
    expect(parsed.failure?.code).toBe("unknown_failure"); expect(parsed.failure?.retryable).toBe(true); expect(JSON.stringify(parsed.failure)).not.toContain("secret");
    const safe = parseAnalysisJob({ ...job("failed"), failure: { code: "provider_refusal", message: "raw secret", retryable: false } }, reportId); expect(safe.failure?.message).toBe("The analysis service declined this request.");
  });
  it.each([
    { ...job(), id: "bad" }, { ...job(), report_id: jobId }, { ...job(), state: "completed" }, { ...job(), attempt_count: 0 }, { ...job(), draft_revision: -1 },
    { ...job(), attempts: [] }, { ...job(), attempts: [{ ...job().attempts[0], ordinal: 2 }] }, { ...job(), attempts: [job().attempts[0], job().attempts[0]] },
    { ...job(), attempts: [{ ...job().attempts[0], state: "failed" }] }, { ...job(), attempts: [{ ...job().attempts[0], queued_at: "invalid" }] },
    { ...job(), failure: { code: "x", message: "x", retryable: "yes" } }, { ...job(), result_id: jobId }, { ...job("succeeded"), result: { id: jobId } },
  ])("rejects malformed identity/counters/attempts/results", (value) => { expect(() => parseAnalysisJob(value, reportId, jobId)).toThrow(ReportApiError); });
  it("rejects mismatched job IDs, malformed collection envelopes and wrong mutation acknowledgement", async () => {
    respond({ data: { ...job(), id: reportId } }); await expect(getAnalysisJob(reportId, jobId)).rejects.toMatchObject({ code: "invalid_response" });
    respond({ data: [], page: { limit: 25, has_more: true, next_cursor: null } }); await expect(listAnalysisJobs(reportId)).rejects.toMatchObject({ code: "invalid_response" });
    respond({ data: job() }); await expect(retryAnalysis(reportId, jobId, { expected_attempt_count: 1 }, "key")).rejects.toMatchObject({ code: "invalid_response" });
    respond({ data: { ...job(), dataset_id: reportId } }); await expect(createAnalysis(reportId, { expected_revision: 1, dataset_id: readyReport.current_dataset_id!, metric_result_set_id: readyReport.current_metric_result_set_id! }, "key")).rejects.toMatchObject({ code: "invalid_response" });
  });
  it.each([[401,"unauthenticated"],[404,"resource_not_found"],[409,"revision_conflict"],[409,"idempotency_conflict"],[409,"job_not_retryable"],[422,"validation_failed"],[503,"unknown_provider_code"]])("normalizes %s %s without importing source/provider copy", async (status, code) => {
    respond({ error: { code, message: "raw secret<script>", retryable: true } }, Number(status));
    try { await getAnalysisJob(reportId, jobId); expect.fail("should fail"); } catch (cause) { const error = analysisError(cause); expect(error.status).toBe(status); expect(error.message).not.toMatch(/secret|script|mapping/); expect(error.code).toBe(code === "unknown_provider_code" ? "request_failed" : code); }
  });
  it("preserves existing import error copy and contextualizes analysis uncertainty", async () => {
    expect(errorFromResponse(409, { error: { code: "revision_conflict" } }).message).toContain("mapping");
    fetcher.mockRejectedValueOnce(new Error("raw secret")); await expect(listAnalysisJobs(reportId)).rejects.toMatchObject({ code: "network_error" });
    fetcher.mockResolvedValueOnce(new Response("broken")); await expect(getAnalysisJob(reportId, jobId)).rejects.toMatchObject({ code: "invalid_response" });
    expect(analysisError(new Error("credential")).message).not.toContain("credential");
  });
});
