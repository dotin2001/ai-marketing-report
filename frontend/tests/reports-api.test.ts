import { afterEach, describe, expect, it, vi } from "vitest";

import { createReport, getReport, listReports, ReportApiError } from "@/lib/reports-api";

const summary = {
  id: "9bc2cebd-523a-4a59-b647-9a686ab489d4",
  name: "Quarterly report",
  period: { start_date: "2026-01-01", end_date: "2026-01-31" },
  stage: "created",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("report API boundary", () => {
  it("requests an opaque cursor with browser credentials and parses the page", async () => {
    const fetcher = vi.fn().mockResolvedValue(json({
      data: [summary],
      page: { limit: 25, has_more: true, next_cursor: "opaque+/cursor" },
    }));
    vi.stubGlobal("fetch", fetcher);

    const page = await listReports("opaque+/cursor");

    expect(page.data[0].name).toBe("Quarterly report");
    expect(page.page.next_cursor).toBe("opaque+/cursor");
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/reports?limit=25&cursor=opaque%2B%2Fcursor",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });

  it("sends the creation key and keeps the report detail typed", async () => {
    const fetcher = vi.fn().mockImplementation(async () =>
      json({ data: { ...summary, active_draft: { id: "88888888-8888-4888-8888-888888888888", revision: 1 }, current_dataset_id: null, current_metric_result_set_id: null, current_analysis_result_id: null, objectives: ["Growth"], current_source_id: null } }, 201));
    vi.stubGlobal("fetch", fetcher);

    const command = {
      name: "Quarterly report",
      period: summary.period,
      objectives: ["Growth"],
    };
    expect((await createReport(command, "command-123")).id).toBe(summary.id);
    expect(fetcher).toHaveBeenCalledWith("/api/v1/reports", expect.objectContaining({
      method: "POST",
      headers: expect.any(Headers),
      body: JSON.stringify(command),
    }));
    expect(fetcher.mock.calls[0][1].headers.get("Idempotency-Key")).toBe("command-123");
    expect((await getReport(summary.id)).objectives).toEqual(["Growth"]);
    expect((await getReport(summary.id)).current_source_id).toBeNull();
  });

  it("retains a current source ID and rejects malformed report detail", async () => {
    const sourceId = "11111111-1111-4111-8111-111111111111";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ data: {
      ...summary, active_draft: { id: "88888888-8888-4888-8888-888888888888", revision: 1 }, current_dataset_id: null, current_metric_result_set_id: null, current_analysis_result_id: null, objectives: ["Growth"], current_source_id: sourceId,
    } })).mockResolvedValueOnce(json({ data: { ...summary, objectives: ["Growth"] } })));
    expect((await getReport(summary.id)).current_source_id).toBe(sourceId);
    await expect(getReport(summary.id)).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("keeps authentication separate from an empty collection", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({
      error: { code: "unauthenticated", message: "Authentication is required.", retryable: false },
    }, 401)));
    await expect(listReports()).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
  });

  it("retains safe 422 field paths", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: {
      code: "validation_failed", message: "Invalid fields.", retryable: false,
      details: [{ code: "invalid_period", message: "End date is too early.", path: ["period", "end_date"] }],
    } }, 422)));
    const command = { name: "Report", period: summary.period, objectives: ["Growth"] };
    await expect(createReport(command, "key")).rejects.toMatchObject({
      status: 422, code: "validation_failed",
      details: [{ path: ["period", "end_date"] }],
    });
  });

  it("normalizes a network or malformed success response without provider text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("provider-secret")));
    await expect(listReports()).rejects.toMatchObject({
      code: "network_error", message: "Could not connect to the report service.",
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: [], page: {} })));
    await expect(listReports()).rejects.toBeInstanceOf(ReportApiError);
  });
});

describe("analysis references on report detail", () => {
  const detail = { ...summary, objectives: ["Growth"], current_source_id: null, active_draft: { id: summary.id, revision: 3 }, current_dataset_id: null, current_metric_result_set_id: null, current_analysis_result_id: null };
  it("retains valid draft/reference fields while tolerating additive fields", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: { ...detail, current_dataset_id: summary.id, current_metric_result_set_id: summary.id, future: true } })));
    const report = await getReport(summary.id); expect(report.active_draft).toEqual(detail.active_draft); expect(report.current_dataset_id).toBe(summary.id); expect(report.current_analysis_result_id).toBeNull();
  });
  it.each([{ ...detail, active_draft: null }, { ...detail, active_draft: { id: summary.id, revision: 0 } }, { ...detail, current_dataset_id: "invalid" }, { ...detail, current_metric_result_set_id: undefined }, { ...detail, current_analysis_result_id: 12 }])("rejects malformed runtime references", async (value) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ data: value }))); await expect(getReport(summary.id)).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("report removal transport", () => {
  it("sends DELETE with CSRF and a caller key, without a body", async () => {
    const { removeReport } = await import("@/lib/reports-api");
    const fetcher = vi.fn().mockResolvedValue(json({ data: { report_id: summary.id, removed: true } }));
    vi.stubGlobal("fetch", fetcher);
    expect(await removeReport(summary.id, "intent-1")).toEqual({ report_id: summary.id, removed: true });
    const [url, options] = fetcher.mock.calls[0];
    expect(url).toBe(`/api/v1/reports/${summary.id}`);
    expect(options.method).toBe("DELETE");
    expect(options.body).toBeUndefined();
    expect(options.headers.get("Idempotency-Key")).toBe("intent-1");
    expect(options.headers.get("X-CSRF-Token")).toBe("c".repeat(43));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed acknowledgements without replaying", async () => {
    const { removeReport } = await import("@/lib/reports-api");
    for (const data of [{ report_id: summary.id, removed: false }, { report_id: "foreign", removed: true }, null]) {
      const fetcher = vi.fn().mockResolvedValue(json({ data }));
      vi.stubGlobal("fetch", fetcher);
      await expect(removeReport(summary.id, "same-intent")).rejects.toMatchObject({ code: "invalid_response" });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it("preserves active-job, session, not-found and uncertain outcomes without replay", async () => {
    const { removeReport } = await import("@/lib/reports-api");
    for (const [status, code] of [[409, "invalid_state"], [404, "resource_not_found"], [403, "forbidden"], [401, "unauthenticated"], [500, "internal_error"]] as const) {
      const fetcher = vi.fn().mockResolvedValue(json({ error: { code } }, status));
      vi.stubGlobal("fetch", fetcher);
      await expect(removeReport(summary.id, "same-intent")).rejects.toMatchObject({ status });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const fetcher = vi.fn().mockRejectedValue(new TypeError("lost response"));
    vi.stubGlobal("fetch", fetcher);
    await expect(removeReport(summary.id, "same-intent")).rejects.toMatchObject({ status: 0 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
