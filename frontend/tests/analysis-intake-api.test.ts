import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseIntakePreview, preflightIntake } from "@/lib/analysis-intake-api";
import { IntakeSession } from "@/lib/analysis-intake-state";
import { ReportApiError } from "@/lib/api-client";
import { intake, csvFile, intakeReport } from "./intake-fixtures";
import { configuration, source, validation, deferred } from "./import-fixtures";

vi.mock("@/lib/reports-api", async original => ({ ...await original<typeof import("@/lib/reports-api")>(), createReport: vi.fn(), getReport: vi.fn() }));
vi.mock("@/lib/sources-api", async original => ({ ...await original<typeof import("@/lib/sources-api")>(), attachCsv: vi.fn() }));
vi.mock("@/lib/imports-api", async original => ({ ...await original<typeof import("@/lib/imports-api")>(), saveImportConfiguration: vi.fn(), getImportConfiguration: vi.fn(), validateImport: vi.fn() }));
const reports = await import("@/lib/reports-api"), sources = await import("@/lib/sources-api"), imports = await import("@/lib/imports-api");
const fetchMock = vi.fn();
function blobText(blob: Blob): Promise<string> { return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(blob); }); }
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock); fetchMock.mockReset();
  vi.mocked(reports.createReport).mockReset().mockResolvedValue(intakeReport);
  vi.mocked(reports.getReport).mockReset().mockResolvedValue(intakeReport);
  vi.mocked(sources.attachCsv).mockReset().mockResolvedValue(source);
  vi.mocked(imports.saveImportConfiguration).mockReset().mockResolvedValue(configuration);
  vi.mocked(imports.getImportConfiguration).mockReset().mockResolvedValue(configuration);
  vi.mocked(imports.validateImport).mockReset().mockResolvedValue(validation);
});

describe("strict stateless preflight", () => {
  it("parses exact decimal samples and sends multipart without a manual content type or idempotency key", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: intake }), { status: 200 })));
    const file = csvFile(), text = `  ${intake.request}  `;
    const data = await preflightIntake(file, text, {});
    expect(data.validation?.normalized_preview?.rows[0].values.spend).toBe("0.100000000000000001");
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/analysis-intake/preview");
    const wire = await blobText(options.body as Blob);
    expect(wire).toContain(`name="request"\r\n\r\n${text}\r\n--`);
    expect(wire).toContain('name="options"\r\n\r\n{}\r\n--');
    expect(wire).toContain(`filename="${file.name}"`);
    expect((options.body as Blob).type).toMatch(/^multipart\/form-data; boundary=mra-intake-/);
    expect(options.headers.get("Content-Type")).toBeNull(); expect(options.headers.get("Idempotency-Key")).toBeNull(); expect(options.headers.get("X-CSRF-Token")).toBe("c".repeat(43));
    await preflightIntake(file, text, { mappings: [] });
    expect(await blobText(fetchMock.mock.calls[1][1].body as Blob)).toContain('name="options"\r\n\r\n{"mappings":[]}\r\n--');
    expect(reports.createReport).not.toHaveBeenCalled();
  });
  it.each([
    { ...intake, confirmed: true }, { ...intake, file_checksum_sha256: "invented" },
    { ...intake, raw_preview: { ...intake.raw_preview, total_records: 3 } },
    { ...intake, validation: null }, { ...intake, metadata: { ...intake.metadata, period: null } },
    { ...intake, date_format: "automatic" }, { ...intake, mappings: [...intake.mappings, intake.mappings[0]] },
    { ...intake, validation: { ...intake.validation, error_count: 1 } },
    { ...intake, validation: { ...intake.validation, accepted_row_count: 2 } },
  ])("rejects malformed evidence rather than enabling continuation", data => { expect(() => parseIntakePreview({ data })).toThrow(ReportApiError); });
  it("accepts clarification with null validation and scrubs provider error details", async () => {
    const data = { ...intake, status: "needs_clarification", validation: null, questions: [{ code: "missing_required_mapping", severity: "error", message: "Choose date column.", canonical_field: "date", source_column_ordinal: null, source_record_index: null, related_record_index: null, action: "choose_mapping", candidate_ordinals: [0], supported_date_formats: [] }] };
    expect(parseIntakePreview({ data }).status).toBe("needs_clarification");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { code: "internal_error", message: "private-provider-data", details: [] } }), { status: 500 }));
    await expect(preflightIntake(csvFile(), intake.request, {})).rejects.not.toHaveProperty("message", "private-provider-data");
  });
});

describe("ordered durable intent", () => {
  it("creates/uploads/saves/validates only after explicit advance with exact request, bytes and revisions", async () => {
    const file = csvFile(), session = new IntakeSession(file, intake), steps: string[] = [];
    expect(reports.createReport).not.toHaveBeenCalled();
    const result = await session.advance(step => steps.push(step));
    expect(reports.createReport).toHaveBeenCalledWith({ name: intake.metadata.name, period: intake.metadata.period, objectives: [intake.request] }, session.createKey);
    expect(sources.attachCsv).toHaveBeenCalledWith(intakeReport.id, file, session.uploadKey, expect.any(Function));
    expect(imports.saveImportConfiguration).toHaveBeenCalledWith(intakeReport.id, source.id, { normalization_policy_version: "normalize-v1", date_format: null, mappings: intake.mappings, expected_revision: 0 });
    expect(imports.validateImport).toHaveBeenCalledWith(intakeReport.id, source.id, 1);
    expect(result.validation).toEqual(validation); expect(steps).toHaveLength(5);
  });
  it.each(["create", "upload"])("replays unchanged %s acknowledgement without repeating completed steps", async operation => {
    const lost = new ReportApiError(0, "network_error", "Response lost", true);
    if (operation === "create") vi.mocked(reports.createReport).mockRejectedValueOnce(lost);
    else vi.mocked(sources.attachCsv).mockRejectedValueOnce(lost);
    const session = new IntakeSession(csvFile(), intake);
    await expect(session.advance(() => {})).rejects.toBe(lost);
    await session.advance(() => {});
    if (operation === "create") expect(vi.mocked(reports.createReport).mock.calls[1]).toEqual(vi.mocked(reports.createReport).mock.calls[0]);
    else {
      expect(reports.createReport).toHaveBeenCalledTimes(1);
      expect(vi.mocked(sources.attachCsv).mock.calls[1].slice(0, 3)).toEqual(vi.mocked(sources.attachCsv).mock.calls[0].slice(0, 3));
    }
  });
  it("reconciles uncertain mapping writes by exact saved settings without another blind write", async () => {
    vi.mocked(imports.saveImportConfiguration).mockRejectedValueOnce(new ReportApiError(502, "invalid_response", "Unknown outcome", true));
    const session = new IntakeSession(csvFile(), intake);
    await expect(session.advance(() => {})).rejects.toThrow();
    await session.advance(() => {});
    expect(imports.getImportConfiguration).toHaveBeenCalledTimes(1);
    expect(imports.saveImportConfiguration).toHaveBeenCalledTimes(1);
    expect(reports.createReport).toHaveBeenCalledTimes(1);
    expect(sources.attachCsv).toHaveBeenCalledTimes(1);
  });
  it("stops checksum/conflicting saved revision instead of creating a replacement intent", async () => {
    vi.mocked(sources.attachCsv).mockResolvedValueOnce({ ...source, checksum_sha256: "e".repeat(64) });
    const session = new IntakeSession(csvFile(), intake);
    await expect(session.advance(() => {})).rejects.toHaveProperty("code", "stale_input");
    expect(session.blocked).toBe(true); expect(imports.saveImportConfiguration).not.toHaveBeenCalled();
    await expect(session.advance(() => {})).rejects.toHaveProperty("code", "revision_conflict");
    expect(reports.createReport).toHaveBeenCalledTimes(1);
  });
  it("retains prior steps through validation failures and suppresses concurrent advance", async () => {
    const pending = deferred<typeof validation>(); vi.mocked(imports.validateImport).mockReturnValueOnce(pending.promise);
    const session = new IntakeSession(csvFile(), intake), first = session.advance(() => {});
    await vi.waitFor(() => expect(imports.validateImport).toHaveBeenCalledTimes(1));
    await expect(session.advance(() => {})).rejects.toHaveProperty("status", 409);
    pending.reject(new ReportApiError(401, "unauthenticated", "Sign in", false)); await expect(first).rejects.toHaveProperty("status", 401);
    await session.advance(() => {});
    expect(reports.createReport).toHaveBeenCalledTimes(1); expect(sources.attachCsv).toHaveBeenCalledTimes(1); expect(imports.saveImportConfiguration).toHaveBeenCalledTimes(1);
  });
});
