import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEditorReport, parseDraft, parseDataset, parseMetrics, parseAI, patchDraft, editorError, readEditor } from "@/lib/editor-api";
import { ReportApiError } from "@/lib/api-client";
import { draft, report, rawDraft, rawReport, metric, id, instant, analysis } from "./editor-fixtures";
const fetcher = vi.fn();
const respond = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const dataset = { id: id(3), report_id: id(1), source_id: id(4), canonical_data_identity: "canonical-v1", period_start: "2026-01-01", period_end: "2026-01-31", metric_result_set_id: id(7) };
const ready = () => report({ current_dataset_id: id(3), current_source_id: id(4), current_metric_result_set_id: id(7), active_draft: draft({ current_metric_result_set_id: id(7) }) });
function job(n = 9, attached = id(8)) { return { id: id(n), report_id: id(1), state: "succeeded", attempt_count: 1, created_at: instant, updated_at: instant, failure: null, dataset_id: id(3), metric_result_set_id: id(7), draft_id: id(2), draft_revision: 1, attempts: [{ ordinal: 1, state: "succeeded", queued_at: instant, started_at: instant, finished_at: instant, failure: null }], result_id: attached, result: { ...analysis, id: attached, ...Object.fromEntries(Object.entries(analysis.sections).map(([s, items]) => [s, items.map((v, i) => ({ ...v, ordinal: i + 1 }))])) } }; }
const page = (data: unknown[], cursor: string | null = null) => ({ data, page: { limit: 25, has_more: cursor !== null, next_cursor: cursor } });
beforeEach(() => { vi.stubGlobal("fetch", fetcher); fetcher.mockReset(); }); afterEach(() => vi.unstubAllGlobals());
describe("editor public boundaries", () => {
  it("accepts empty arrays/null references and ignores additive fields", () => { expect(parseEditorReport({ ...rawReport(), owner_secret: "discard" }, id(1))).toEqual(report()); expect(parseDraft({ ...rawDraft(), version: "discard" }, id(1))).toEqual(draft()); });
  it.each(["narrative", "claims", "limitations", "charts"])("rejects null %s collection", field => { expect(() => parseDraft({ ...rawDraft(), [field]: null }, id(1))).toThrow(); });
  it("rejects wrong report, draft parent, mismatched reference and duplicate item IDs", () => {
    expect(() => parseEditorReport(rawReport(), id(99))).toThrow(); expect(() => parseDraft({ ...rawDraft(), report_id: id(99) }, id(1))).toThrow();
    expect(parseEditorReport({ ...rawReport(), current_metric_result_set_id: id(7) }, id(1)).active_draft.current_metric_result_set_id).toBeNull();
    expect(() => parseDraft({ ...rawDraft(), limitations: [{ id: id(10), ordinal: 1, content: "a" }, { id: id(10), ordinal: 2, content: "b" }] }, id(1))).toThrow();
  });
  it("validates dataset/result-set/canonical/period identities and retains exact available values", () => {
    const d = parseDataset({ ...dataset, extra: true }, ready()); const m = metric({ value: "0.10" }); expect(parseMetrics({ data: [m], result_set_id: id(7), extra: true }, d)[0]).toEqual(m);
    for (const key of ["id", "report_id", "source_id", "metric_result_set_id"]) expect(() => parseDataset({ ...dataset, [key]: id(99) }, ready())).toThrow();
    expect(() => parseMetrics({ data: [m], result_set_id: id(99) }, d)).toThrow(); expect(() => parseMetrics({ data: [m, m], result_set_id: id(7) }, d)).toThrow();
    expect(() => parseMetrics({ data: [{ ...m, canonical_data_identity: "wrong" }], result_set_id: id(7) }, d)).toThrow();
  });
  it.each(["missing_input", "zero_denominator", "invalid_input", "incompatible_currency", "incomparable_period"])("validates unavailable %s without numbers", unavailable_reason => {
    const { value: _v, unit: _u, ...base } = metric() as ReturnType<typeof metric> & { value: string; unit: string }; void _v; void _u;
    const m = { ...base, availability: "unavailable", unavailable_reason, supporting_field: "clicks" };
    expect(parseMetrics({ data: [m], result_set_id: id(7) }, dataset)[0]).toEqual(m);
    expect(() => parseMetrics({ data: [{ ...m, value: "0" }], result_set_id: id(7) }, dataset)).toThrow();
  });
  it("reads all five AI sections, labels and public provenance after a narrative-only revision", () => {
    const r = { ...ready(), current_analysis_result_id: id(8), active_draft: draft({ revision: 5, current_metric_result_set_id: id(7), current_analysis_result_id: id(8) }) };
    const result = parseAI(job(), r, id(9)).result; expect(result).toEqual(analysis);
    expect(() => parseAI(job(9, id(99)), r, id(9))).toThrow(); expect(() => parseAI({ ...job(), dataset_id: id(99) }, r, id(9))).toThrow();
  });
  it("sends PATCH without replay key or protected fields and validates next revision", async () => {
    fetcher.mockResolvedValue(respond({ data: rawDraft(draft({ revision: 2 })) }));
    await patchDraft(id(1), id(2), { expected_revision: 1, limitations: [], objectives: ["forbidden"] } as Parameters<typeof patchDraft>[2]);
    expect(fetcher.mock.calls[0][0]).toBe(`/api/v1/reports/${id(1)}/draft`); const init = fetcher.mock.calls[0][1]; expect(JSON.parse(init.body)).toEqual({ expected_revision: 1, limitations: [] }); expect(init.headers).not.toHaveProperty("Idempotency-Key");
    fetcher.mockResolvedValue(respond({ data: rawDraft() })); await expect(patchDraft(id(1), id(2), { expected_revision: 1, claims: [] })).rejects.toThrow();
  });
  it.each([401, 404, 409, 422, 500])("sanitizes %s errors and field paths", async status => {
    fetcher.mockResolvedValue(respond({ error: { code: status === 409 ? "revision_conflict" : "validation_failed", message: "secret-provider", details: [{ code: "invalid", message: "secret", path: ["claims", 0, "content"] }, { code: "invalid", message: "secret", path: ["credentials", "key"] }] } }, status));
    try { await patchDraft(id(1), id(2), { expected_revision: 1, claims: [] }); } catch (cause) { const e = editorError(cause); expect(e.message).not.toContain("secret"); expect(e.details).toHaveLength(1); }
  });
  it("handles network and malformed success safely", async () => { fetcher.mockRejectedValueOnce(new Error("secret")); await expect(patchDraft(id(1), id(2), { expected_revision: 1, claims: [] })).rejects.toBeInstanceOf(ReportApiError); fetcher.mockResolvedValueOnce(respond({ data: {} })); await expect(patchDraft(id(1), id(2), { expected_revision: 1, claims: [] })).rejects.toThrow(); });
});
describe("reconciled read snapshots", () => {
  it("uses actual unfiltered paths and a final report recheck, with no mutations", async () => {
    fetcher.mockImplementation(async (url: string) => respond(url.includes("analysis-jobs?") ? page([]) : url.endsWith("/metrics") ? { data: [metric()], result_set_id: id(7) } : url.endsWith(`/datasets/${id(3)}`) ? { data: dataset } : { data: rawReport(ready()) }));
    const s = await readEditor(id(1), () => true); expect(s?.metrics).toHaveLength(1); expect(fetcher.mock.calls.map(c => c[0])).toEqual([`/api/v1/reports/${id(1)}`, `/api/v1/reports/${id(1)}/datasets/${id(3)}`, `/api/v1/reports/${id(1)}/analysis-jobs?limit=25`, `/api/v1/reports/${id(1)}/datasets/${id(3)}/metrics`, `/api/v1/reports/${id(1)}`]); expect(fetcher.mock.calls.every(c => !c[1]?.method)).toBe(true);
  });
  it("finds attached output beyond page one without substituting newest history", async () => {
    const r = { ...ready(), current_analysis_result_id: id(8), active_draft: draft({ revision: 3, current_metric_result_set_id: id(7), current_analysis_result_id: id(8) }) };
    fetcher.mockImplementation(async (url: string) => {
      if (url.includes("analysis-jobs?")) return respond(url.includes("cursor=") ? page([job()]) : page([job(10, id(88))], "second"));
      if (url.endsWith(`/analysis-jobs/${id(9)}`)) return respond({ data: job() }); if (url.endsWith(`/analysis-jobs/${id(10)}`)) return respond({ data: job(10, id(88)) });
      return respond(url.endsWith("/metrics") ? { data: [metric()], result_set_id: id(7) } : url.includes("/datasets/") ? { data: dataset } : { data: rawReport(r) });
    }); expect((await readEditor(id(1), () => true))?.analysis).toEqual(analysis);
  });
  it("restarts once for changing references, then fails closed", async () => { let n = 0; fetcher.mockImplementation(async () => respond({ data: rawReport(report({ active_draft: draft({ revision: ++n }) })) })); await expect(readEditor(id(1), () => true)).rejects.toMatchObject({ code: "report_changed" }); expect(n).toBe(4); });
  it("returns null on unmount/route switch and keeps independent panel failures", async () => {
    fetcher.mockResolvedValueOnce(respond({ data: rawReport() })); expect(await readEditor(id(1), () => false)).toBeNull();
    fetcher.mockImplementation(async (url: string) => url.includes("datasets") ? respond({}, 500) : respond({ data: rawReport(ready()) })); const s = await readEditor(id(1), () => true); expect(s?.metricError).toBeTruthy(); expect(s?.report).toEqual(ready());
  });
  it("never hides subordinate authorization loss as a recoverable panel error", async () => { fetcher.mockImplementation(async (url: string) => url.includes("datasets") ? respond({}, 404) : respond({ data: rawReport(ready()) })); await expect(readEditor(id(1), () => true)).rejects.toMatchObject({ status: 404 }); });
});

describe("stale and deferred editor reads", () => {
  it("detects a repeated history cursor instead of substituting a stale job", async () => {
    const r = { ...ready(), current_analysis_result_id: id(8), active_draft: draft({ current_metric_result_set_id: id(7), current_analysis_result_id: id(8) }) }; let n = 20;
    fetcher.mockImplementation(async (url: string) => {
      if (url.includes("analysis-jobs?")) return respond(page([job(++n, id(88))], "repeat"));
      if (url.includes("analysis-jobs/")) return respond({ data: job(n, id(88)) });
      return respond(url.endsWith("/metrics") ? { data: [metric()], result_set_id: id(7) } : url.includes("/datasets/") ? { data: dataset } : { data: rawReport(r) });
    }); const s = await readEditor(id(1), () => true); expect(s?.analysis).toBeNull(); expect(s?.analysisError).toBeTruthy(); expect(n).toBe(22);
  });
  it("discards dependent responses after the caller retires its generation", async () => {
    let release!: (v: Response) => void, live = true;
    fetcher.mockImplementation(async (url: string) => url.includes("analysis-jobs?") ? respond(page([])) : url.includes("datasets") ? new Promise<Response>(resolve => { release = resolve; }) : respond({ data: rawReport(ready()) }));
    const pending = readEditor(id(1), () => live); await vi.waitFor(() => expect(release).toBeTypeOf("function")); live = false; release(respond({ data: dataset })); expect(await pending).toBeNull(); expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("restarts once when a result-set changes and accepts only the rechecked set", async () => {
    const r = ready(), newer = { ...r, current_metric_result_set_id: id(70), active_draft: draft({ revision: 2, current_metric_result_set_id: id(70) }) }; let reads = 0;
    fetcher.mockImplementation(async (url: string) => {
      if (url.includes("analysis-jobs?")) return respond(page([]));
      if (url.endsWith("/metrics")) return respond({ data: [metric()], result_set_id: reads > 2 ? id(70) : id(7) });
      if (url.includes("datasets")) return respond({ data: { ...dataset, metric_result_set_id: reads > 2 ? id(70) : id(7) } });
      return respond({ data: rawReport(++reads === 1 ? r : newer) });
    }); const s = await readEditor(id(1), () => true); expect(s?.report.active_draft.revision).toBe(2); expect(s?.metricError).toBeNull(); expect(reads).toBe(4);
  });
});

it.each(["queued", "running", "failed"])("shows current %s job status even without attached output", async state => {
  const current = { ...job(), state, result_id: null, result: null, attempts: [{ ...job().attempts[0], state }] };
  fetcher.mockImplementation(async (url: string) => respond(url.includes("analysis-jobs?") ? page([current]) : url.includes("analysis-jobs/") ? { data: current } : url.endsWith("/metrics") ? { data: [metric()], result_set_id: id(7) } : url.includes("/datasets/") ? { data: dataset } : { data: rawReport(ready()) }));
  const s = await readEditor(id(1), () => true); expect(s?.activeJob?.state).toBe(state); expect(s?.analysis).toBeNull(); expect(s?.analysisError).toBeNull();
});

it("retains attached AI while a newer current job failed; history is never substituted", async () => {
  const r = { ...ready(), current_analysis_result_id: id(8), active_draft: draft({ current_metric_result_set_id: id(7), current_analysis_result_id: id(8) }) };
  const failed = { ...job(10), state: "failed", result_id: null, result: null, attempts: [{ ...job().attempts[0], state: "failed" }] };
  fetcher.mockImplementation(async (url: string) => respond(url.includes("analysis-jobs?") ? page([failed, job()]) : url.endsWith(`/analysis-jobs/${id(10)}`) ? { data: failed } : url.includes("analysis-jobs/") ? { data: job() } : url.endsWith("/metrics") ? { data: [metric()], result_set_id: id(7) } : url.includes("datasets") ? { data: dataset } : { data: rawReport(r) }));
  const s = await readEditor(id(1), () => true); expect(s?.analysis).toEqual(analysis); expect(s?.activeJob?.state).toBe("failed");
});
