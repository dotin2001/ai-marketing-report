import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnalysisIntake } from "@/app/analysis-intake";
import { ReportApiError } from "@/lib/api-client";
import type { IntakePreview } from "@/lib/analysis-intake-api";
import { intake, csvFile, intakeReport } from "./intake-fixtures";
import { configuration, confirmed, source, validation, deferred, issue } from "./import-fixtures";

vi.mock("@/lib/analysis-intake-api", async original => ({ ...await original<typeof import("@/lib/analysis-intake-api")>(), preflightIntake: vi.fn() }));
vi.mock("@/lib/reports-api", async original => ({ ...await original<typeof import("@/lib/reports-api")>(), createReport: vi.fn(), getReport: vi.fn() }));
vi.mock("@/lib/sources-api", async original => ({ ...await original<typeof import("@/lib/sources-api")>(), attachCsv: vi.fn() }));
vi.mock("@/lib/imports-api", async original => ({ ...await original<typeof import("@/lib/imports-api")>(), saveImportConfiguration: vi.fn(), getImportConfiguration: vi.fn(), validateImport: vi.fn(), confirmImport: vi.fn() }));
const preflight = vi.mocked((await import("@/lib/analysis-intake-api")).preflightIntake);
const reports = await import("@/lib/reports-api"), sources = await import("@/lib/sources-api"), imports = await import("@/lib/imports-api"), auth = await import("@/lib/auth-api");
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
async function loaded() { await waitFor(() => expect(screen.getByRole("button", { name: "Analyze" })).toBeEnabled()); }
function fill(text = intake.request) { fireEvent.change(screen.getByLabelText("CSV file", { exact: true }), { target: { files: [csvFile()] } }); fireEvent.change(screen.getByLabelText("Analysis request", { exact: true }), { target: { value: text } }); }
async function previewed() { await loaded(); fill(); click("Analyze"); await screen.findByRole("heading", { name: "Preview and clarify data" }); }

beforeEach(() => {
  preflight.mockReset().mockResolvedValue(intake);
  vi.mocked(reports.createReport).mockReset().mockResolvedValue(intakeReport);
  vi.mocked(reports.getReport).mockReset().mockResolvedValue(intakeReport);
  vi.mocked(sources.attachCsv).mockReset().mockResolvedValue(source);
  vi.mocked(imports.saveImportConfiguration).mockReset().mockResolvedValue(configuration);
  vi.mocked(imports.getImportConfiguration).mockReset().mockResolvedValue(configuration);
  vi.mocked(imports.validateImport).mockReset().mockResolvedValue(validation);
  vi.mocked(imports.confirmImport).mockReset().mockResolvedValue(confirmed);
  vi.mocked(auth.getAuthSession).mockReset().mockResolvedValue({ principal_id: intakeReport.id, username: "admin", expires_at: "2099-01-01T00:00:00Z", csrf_token: "c".repeat(43) });
});

describe("primary entry and clarification", () => {
  it("requires one nonempty file and bounded request, retains input and associates focused errors", async () => {
    render(<AnalysisIntake />); await loaded(); click("Analyze");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
    expect(screen.getByLabelText("CSV file")).toHaveAttribute("aria-describedby", "intake-file-error");
    expect(screen.getByLabelText("Analysis request")).toHaveAttribute("aria-invalid", "true");
    fill("x".repeat(2001)); click("Analyze"); await screen.findByText("Use at most 2,000 characters.");
    expect(screen.getByLabelText("Analysis request")).toHaveValue("x".repeat(2001));
    expect(preflight).not.toHaveBeenCalled(); expect(reports.createReport).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("CSV file"), { target: { files: [csvFile(), csvFile()] } });
    expect(screen.getByText("Choose exactly one CSV file.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Create a report manually" })).toHaveAttribute("href", "/reports/new");
  });
  it("counts Unicode code points and performs only stateless preview without truncating entered text", async () => {
    render(<AnalysisIntake />); await loaded(); fill("😀".repeat(2000)); click("Analyze");
    await waitFor(() => expect(preflight).toHaveBeenCalledTimes(1));
    expect(preflight.mock.calls[0][1]).toBe("😀".repeat(2000));
    expect(screen.getByLabelText("Analysis request")).toHaveValue("😀".repeat(2000));
    expect(reports.createReport).not.toHaveBeenCalled(); expect(imports.confirmImport).not.toHaveBeenCalled();
  });
  it("shows derived metadata and inert exact samples and invalidates continuation on any correction", async () => {
    render(<AnalysisIntake />); await previewed();
    expect(screen.getByText("Derived from all CSV dates")).toBeVisible();
    expect(screen.getByText("0.100000000000000001")).toBeVisible();
    expect(screen.getByText("<script>claim</script>")).toBeVisible();
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getAllByText("Not mapped").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Continue to data review" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Preflight date format"), { target: { value: "%d/%m/%Y" } });
    expect(screen.queryByRole("button", { name: "Continue to data review" })).not.toBeInTheDocument();
    click("Preview corrections"); await waitFor(() => expect(preflight).toHaveBeenCalledTimes(2));
    expect(preflight.mock.calls[1][2].date_format).toBe("%d/%m/%Y");
  });
  it("makes ambiguous ordinals and date formats actionable, without interpreting absent validation as clean", async () => {
    preflight.mockResolvedValue({ ...intake, status: "needs_clarification", validation: null, metadata: { ...intake.metadata, period: null, period_provenance: null }, questions: [{ code: "duplicate_mapping", severity: "error", message: "Choose the date column.", canonical_field: "date", source_column_ordinal: null, source_record_index: null, related_record_index: null, action: "choose_mapping", candidate_ordinals: [0, 1], supported_date_formats: [] }] });
    render(<AnalysisIntake />); await previewed();
    expect(screen.getByText("Candidate columns: 0, 1")).toBeVisible(); expect(screen.getByText(/Validation could not run/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Continue to data review" })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Column 0: date"), { target: { value: "" } });
    click("Preview corrections"); await waitFor(() => expect(preflight).toHaveBeenCalledTimes(2));
    expect(preflight.mock.calls[1][2].mappings?.some(m => m.canonical_field === "date")).toBe(false);
    expect(reports.createReport).not.toHaveBeenCalled();
  });
  it("ignores late previews after edits and preserves original intent after recoverable errors", async () => {
    const pending = deferred<IntakePreview>(); preflight.mockReturnValueOnce(pending.promise);
    render(<AnalysisIntake />); await loaded(); fill(); click("Analyze");
    fireEvent.change(screen.getByLabelText("Analysis request"), { target: { value: "New objective" } });
    await act(async () => pending.resolve(intake));
    expect(screen.queryByRole("heading", { name: "Preview and clarify data" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Analysis request")).toHaveValue("New objective");
    preflight.mockRejectedValueOnce(new ReportApiError(415, "unsupported_encoding", "Use UTF-8 content.", false)); click("Analyze");
    await screen.findByText("Use UTF-8 content."); expect(screen.getByLabelText("Analysis request")).toHaveValue("New objective");
    expect(screen.getByText(/Selected: test.csv/)).toBeVisible();
  });
});

describe("persisted review and local recovery", () => {
  it("creates one report/source only on continuation, seeds matching saved review and requires every warning before confirmation", async () => {
    const warning = issue("mixed_currency", "warning");
    vi.mocked(imports.validateImport).mockResolvedValue({ ...validation, warning_count: 1, issues: [warning] });
    vi.mocked(imports.getImportConfiguration).mockResolvedValueOnce(configuration).mockResolvedValue({ ...configuration, confirmed_import: confirmed });
    render(<AnalysisIntake />); await previewed();
    expect(reports.createReport).not.toHaveBeenCalled(); click("Continue to data review");
    await screen.findByRole("heading", { name: "Full dataset validation" });
    expect(reports.createReport).toHaveBeenCalledTimes(1); expect(sources.attachCsv).toHaveBeenCalledTimes(1);
    expect(imports.validateImport).toHaveBeenCalledTimes(1); expect(imports.confirmImport).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Analysis request")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Acknowledge mixed_currency/ })); click("Confirm reviewed data");
    const link = await screen.findByRole("link", { name: "Continue to analysis" });
    expect(link).toHaveAttribute("href", `/reports/${intakeReport.id}/analysis`);
    expect(vi.mocked(imports.confirmImport).mock.calls[0][2].acknowledged_warning_ids).toEqual([warning.id]);
  });
  it("retries only the failed upload with its original key and locks input until explicit restart", async () => {
    vi.mocked(sources.attachCsv).mockRejectedValueOnce(new ReportApiError(0, "network_error", "Upload response lost.", true));
    render(<AnalysisIntake />); await previewed(); click("Continue to data review");
    await screen.findByText("Upload response lost.");
    expect(screen.getByRole("link", { name: "Open the existing report" })).toHaveAttribute("href", `/reports/${intakeReport.id}/import`);
    expect(screen.getByLabelText("Analysis request")).toBeDisabled(); click("Retry prepared intake");
    await screen.findByRole("heading", { name: "Full dataset validation" });
    expect(reports.createReport).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sources.attachCsv).mock.calls[1].slice(0, 3)).toEqual(vi.mocked(sources.attachCsv).mock.calls[0].slice(0, 3));
    click("Start a new intake"); expect(screen.getByLabelText("Analysis request")).toBeDisabled(); click("Confirm new intake");
    expect(screen.getByLabelText("Analysis request")).toHaveValue(""); expect(screen.getByLabelText("CSV file")).toHaveFocus();
    expect(reports.createReport).toHaveBeenCalledTimes(1);
  });
  it("does not seed stale saved validation or silently confirm an edited mapping", async () => {
    vi.mocked(imports.getImportConfiguration).mockResolvedValue({ ...configuration, revision: 2 });
    render(<AnalysisIntake />); await previewed(); click("Continue to data review");
    await screen.findByText(/Saved revision 2/);
    expect(screen.queryByRole("heading", { name: "Full dataset validation" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled();
  });
  it("suppresses duplicate clicks and reuses a frozen confirmation command after response loss", async () => {
    const pending = deferred<typeof confirmed>(); vi.mocked(imports.confirmImport).mockReturnValueOnce(pending.promise).mockResolvedValue(confirmed);
    render(<AnalysisIntake />); await previewed(); const continuation = screen.getByRole("button", { name: "Continue to data review" }); fireEvent.click(continuation); fireEvent.click(continuation);
    await screen.findByRole("heading", { name: "Full dataset validation" }); click("Confirm reviewed data"); click("Confirm reviewed data");
    await act(async () => pending.reject(new ReportApiError(0, "network_error", "Lost confirmation response.", true)));
    click("Retry unchanged confirmation"); await waitFor(() => expect(imports.confirmImport).toHaveBeenCalledTimes(2));
    expect(vi.mocked(imports.confirmImport).mock.calls[1]).toEqual(vi.mocked(imports.confirmImport).mock.calls[0]);
    expect(reports.createReport).toHaveBeenCalledTimes(1);
  });
  it("preserves File/request on expired session and requires explicit session check then retry", async () => {
    vi.mocked(sources.attachCsv).mockRejectedValueOnce(new ReportApiError(401, "unauthenticated", "Sign in again.", false));
    render(<AnalysisIntake />); await previewed(); click("Continue to data review"); await screen.findByText("Sign in again.");
    expect(screen.getByRole("button", { name: "Retry prepared intake" })).toBeDisabled();
    expect(screen.getByLabelText("Analysis request")).toHaveValue(intake.request);
    expect(screen.getByRole("link", { name: "Sign in in another tab" })).toHaveAttribute("target", "_blank");
    click("Check session"); await waitFor(() => expect(screen.getByRole("button", { name: "Retry prepared intake" })).toBeEnabled());
    expect(sources.attachCsv).toHaveBeenCalledTimes(1); click("Retry prepared intake");
    await screen.findByRole("heading", { name: "Full dataset validation" }); expect(reports.createReport).toHaveBeenCalledTimes(1);
  });
});
