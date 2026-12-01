import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmImport, getImportConfiguration, parseConfiguration, parseValidation, saveImportConfiguration, validateImport } from "@/lib/imports-api";
import { ReportApiError } from "@/lib/api-client";
import { configuration, confirmed, issue, reportId, sourceId, validation } from "./import-fixtures";
const fetchMock = vi.fn();
const base = `/api/v1/reports/${reportId}/sources/${sourceId}/import-configuration`;
function respond(data: unknown) { fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data }), { status: 200 })); }
beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal("fetch", fetchMock); });
describe("import review transport", () => {
  it("reads null and current confirmation without mutations or losing additive fields", async () => {
    respond(null); expect(await getImportConfiguration(reportId, sourceId)).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe(base); expect(fetchMock.mock.calls[0][1].method).toBeUndefined();
    respond({ ...configuration, confirmed_import: confirmed, future_field: "ignored" });
    expect((await getImportConfiguration(reportId, sourceId))?.confirmed_import).toEqual(confirmed);
  });
  it("sends exact save, validate and confirmation bodies with revision and replay key", async () => {
    const command = { expected_revision: 0, normalization_policy_version: "normalize-v1" as const, date_format: null, mappings: configuration.mappings };
    respond(configuration); await saveImportConfiguration(reportId, sourceId, command);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "PUT", body: JSON.stringify(command), credentials: "same-origin" });
    respond(validation); expect(await validateImport(reportId, sourceId, 1)).toEqual(validation);
    expect(fetchMock.mock.calls[1]).toEqual([`${base}/validate`, expect.objectContaining({ method: "POST", body: '{"expected_revision":1}' })]);
    const payload = { validation_id: validation.id, expected_revision: 1, acknowledged_warning_ids: [issue("mixed_currency", "warning").id] };
    for (let i = 0; i < 2; i++) { respond(confirmed); await confirmImport(reportId, sourceId, payload, "same-key"); }
    for (const call of fetchMock.mock.calls.slice(2)) { expect(call[0]).toBe(`${base}/confirm`); expect(call[1].headers.get("Idempotency-Key")).toBe("same-key"); expect(call[1]).toMatchObject({ body: JSON.stringify(payload), headers: expect.any(Headers) }); }
  });
  it("preserves exact values and warning identities and accepts blocked full-dataset evidence", () => {
    const warnings = [issue("duplicate_row", "warning")];
    expect(parseValidation({ ...validation, issues: warnings, warning_count: 1 }).issues).toEqual(warnings);
    expect(parseValidation(validation).normalized_preview?.rows[0].values.spend).toBe("0.100000000000000001");
    const blocked = parseValidation({ ...validation, error_count: 1, confirmation_blocked: true, rejected_row_count: 2, normalized_preview: null, preview_identity: null, issues: [issue("invalid_count", "error")] });
    expect(blocked.issues[0].source_record_index).toBe(60);
  });
  it.each([
    { ...configuration, revision: 0 }, { ...configuration, confirmed_import: { ...confirmed, revision: 2 } },
    { ...configuration, date_format: "auto" }, { ...configuration, mappings: [...configuration.mappings, configuration.mappings[0]] },
    { ...configuration, id: "invalid" }, { ...configuration, confirmed_import: undefined },
  ])("rejects malformed configuration", (bad) => { expect(() => parseConfiguration(bad)).toThrow(ReportApiError); });
  it.each([
    { ...validation, error_count: 1 }, { ...validation, warning_count: 2 }, { ...validation, confirmed: true },
    { ...validation, normalized_preview: null }, { ...validation, preview_identity: "bad" },
    { ...validation, normalized_preview: { ...validation.normalized_preview, returned_records: 2 } },
    { ...validation, normalized_preview: { ...validation.normalized_preview, rows: [{ source_record_index: 1, values: { clicks: 0 }, truncated_fields: [] }] } },
    { ...validation, issues: [issue("x", "warning"), issue("x", "warning")], warning_count: 2 },
    { ...validation, period_start: "2026-99-99" },
  ])("rejects incomplete or malformed validation evidence", (bad) => { expect(() => parseValidation(bad)).toThrow(ReportApiError); });
  it.each([[401, "unauthenticated"], [404, "resource_not_found"], [409, "revision_conflict"], [409, "stale_input"], [409, "warning_acknowledgement_required"], [409, "idempotency_conflict"], [422, "validation_failed"], [413, "validation_response_too_large"], [503, "provider_raw_secret"]])("normalizes %s %s safely", async (status, code) => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code, message: "secret source text", details: [{ code: "invalid_field", message: "secret cell", path: ["mappings", 0, "canonical_field"] }] } }), { status: Number(status) }));
    try { await getImportConfiguration(reportId, sourceId); expect.fail("request should fail"); } catch (e) { expect(e).toBeInstanceOf(ReportApiError); expect(String(e)).not.toContain("secret"); expect((e as ReportApiError).code).toBe(code === "provider_raw_secret" ? "request_failed" : code); expect((e as ReportApiError).details[0].path).toEqual(["mappings", 0, "canonical_field"]); }
  });
  it("handles lost or invalid responses and mismatched identities safely", async () => {
    fetchMock.mockRejectedValueOnce(new Error("secret")); await expect(validateImport(reportId, sourceId, 1)).rejects.toMatchObject({ code: "network_error" });
    fetchMock.mockResolvedValueOnce(new Response("not-json")); await expect(getImportConfiguration(reportId, sourceId)).rejects.toMatchObject({ code: "invalid_response" });
    respond({ ...validation, revision: 2 }); await expect(validateImport(reportId, sourceId, 1)).rejects.toMatchObject({ code: "invalid_response" });
    respond({ ...configuration, source_id: reportId }); await expect(getImportConfiguration(reportId, sourceId)).rejects.toMatchObject({ code: "invalid_response" });
  });
});
