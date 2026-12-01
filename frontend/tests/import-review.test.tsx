import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImportReview } from "@/app/reports/[reportId]/import/import-review";
import { ReportApiError } from "@/lib/api-client";
import type { ImportConfiguration, ImportValidation } from "@/lib/imports-api";
import { configuration, confirmed, deferred, issue, preview, report, source, validation } from "./import-fixtures";
vi.mock("@/lib/imports-api", async (original) => ({ ...await original<typeof import("@/lib/imports-api")>(), getImportConfiguration: vi.fn(), saveImportConfiguration: vi.fn(), validateImport: vi.fn(), confirmImport: vi.fn() }));
const api = await import("@/lib/imports-api");
const get = vi.mocked(api.getImportConfiguration), save = vi.mocked(api.saveImportConfiguration), validate = vi.mocked(api.validateImport), confirm = vi.mocked(api.confirmImport);
const refresh = vi.fn().mockResolvedValue(report);
const props = { report, source, preview, refreshReport: refresh };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
async function loaded() { await screen.findByText(/Saved revision 1/); }
async function validated() { click("Validate data"); await screen.findByText("Full dataset validation"); }
function changeFormat(value = "%d/%m/%Y") { fireEvent.change(screen.getByLabelText("Date format"), { target: { value } }); }
beforeEach(() => {
  get.mockReset().mockResolvedValue(configuration); save.mockReset().mockResolvedValue({ ...configuration, revision: 2, date_format: "%d/%m/%Y" }); validate.mockReset().mockResolvedValue(validation); confirm.mockReset().mockResolvedValue(confirmed); refresh.mockReset().mockResolvedValue(report);
  let id = 0; vi.stubGlobal("crypto", { randomUUID: () => `review-command-${++id}` });
});
describe("CSV review", () => {
  it("restores saved and confirmed states without any automatic writes, validation or analysis", async () => {
    get.mockResolvedValue({ ...configuration, confirmed_import: confirmed });
    render(<ImportReview {...props} />); await loaded();
    expect(screen.getByText("Reviewed data confirmed")).toBeInTheDocument();
    expect(screen.getByText(confirmed.dataset_id)).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled(); expect(validate).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled();
  });
  it("suggests only unique exact headers and keeps repeated headers and header-only data ordinal-based", async () => {
    get.mockResolvedValue(null);
    render(<ImportReview {...props} preview={{ ...preview, columns: [{ ordinal: 0, original_header: "date" }, { ordinal: 1, original_header: "date" }, { ordinal: 2, original_header: "currency" }, { ordinal: 3, original_header: "Clicks" }], rows: [], total_records: 0 }} />);
    await screen.findByText(/No saved configuration/);
    expect(screen.getByLabelText("Column 0: date")).toHaveValue(""); expect(screen.getByLabelText("Column 1: date")).toHaveValue("");
    expect(screen.getByLabelText("Column 2: currency")).toHaveValue("currency"); expect(screen.getByLabelText("Column 3: Clicks")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Column 0: date"), { target: { value: "date" } });
    const other = screen.getByLabelText("Column 1: date"); expect(other.querySelector('option[value="date"]')).toBeDisabled();
    click("Save mapping"); await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][2]).toMatchObject({ expected_revision: 0, mappings: [{ source_column_ordinal: 2, canonical_field: "currency" }, { source_column_ordinal: 0, canonical_field: "date" }] });
  });
  it("saves corrected date settings with CAS then requires explicit revalidation", async () => {
    render(<ImportReview {...props} />); await loaded(); changeFormat(); click("Save mapping");
    await screen.findByText(/Mapping saved at revision 2/);
    expect(save.mock.calls[0][2]).toMatchObject({ expected_revision: 1, date_format: "%d/%m/%Y" });
    expect(validate).not.toHaveBeenCalled(); expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled();
    validate.mockResolvedValue({ ...validation, revision: 2 }); click("Validate data"); await screen.findByText("Full dataset validation");
    expect(validate).toHaveBeenCalledWith(report.id, source.id, 2);
  });
  it.each(["invalid_count", "missing_value", "ambiguous_date", "unsupported_currency", "empty_dataset", "missing_required_mapping", "missing_measure_mapping"])("displays full located %s evidence and blocks confirmation", async (code) => {
    validate.mockResolvedValue({ ...validation, normalized_preview: null, preview_identity: null, error_count: 1, rejected_row_count: 2, confirmation_blocked: true, issues: [issue(code, "error")] });
    render(<ImportReview {...props} />); await loaded(); await validated();
    expect(screen.getByText(`error: ${code}`)).toBeInTheDocument(); expect(screen.getByText(/Record 60/)).toBeInTheDocument(); expect(screen.getByText(/Field clicks · Column 3/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument(); click("Confirm reviewed data"); expect(confirm).not.toHaveBeenCalled();
  });
  it("renders backend exact numeric text, absent measures, zero and shortened inert values", async () => {
    render(<ImportReview {...props} />); await loaded(); await validated();
    expect(screen.getByText("9007199254740993")).toBeInTheDocument(); expect(screen.getByText("0.100000000000000001")).toBeInTheDocument(); expect(screen.getAllByText("Not mapped").length).toBeGreaterThan(0);
    expect(screen.getByText("<script>claim</script>")).toBeInTheDocument(); expect(document.querySelector("script")).toBeNull();
    expect(screen.getByRole("table")).toHaveAccessibleName("Backend-normalized sample for saved revision 1");
    validate.mockResolvedValue({ ...validation, normalized_preview: { ...validation.normalized_preview!, rows: [{ source_record_index: 2, values: { clicks: "0", campaign_name: "=SUM(1)" }, truncated_fields: ["campaign_name"] }] } });
    click("Validate data"); await screen.findByText("=SUM(1)"); expect(screen.getByText("0")).toBeInTheDocument(); expect(screen.getByText("Shortened display")).toBeInTheDocument();
  });
  it("requires exactly current warning UUIDs and explains fixed treatment", async () => {
    const warnings = [issue("unmapped_column", "warning", 1), issue("duplicate_row", "warning", 2), issue("mixed_currency", "warning", 3)];
    validate.mockResolvedValue({ ...validation, warning_count: 3, issues: warnings });
    render(<ImportReview {...props} />); await loaded(); await validated();
    expect(screen.getByText("Both duplicate records remain included.")).toBeInTheDocument(); expect(screen.getByText(/separate currency partitions/)).toBeInTheDocument(); expect(screen.getByText(/Related record 1/)).toBeInTheDocument();
    const boxes = screen.getAllByRole("checkbox"); fireEvent.click(boxes[0]); fireEvent.click(boxes[1]); expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled(); fireEvent.click(boxes[2]); expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeEnabled();
    click("Validate data"); await waitFor(() => expect(screen.getAllByRole("checkbox").every((box) => !(box as HTMLInputElement).checked)).toBe(true));
    screen.getAllByRole("checkbox").forEach((box) => fireEvent.click(box));
    get.mockResolvedValue({ ...configuration, confirmed_import: confirmed }); click("Confirm reviewed data"); await screen.findByText("Reviewed data confirmed");
    expect(confirm.mock.calls[0][2].acknowledged_warning_ids).toEqual(warnings.map((w) => w.id).sort()); expect(refresh).toHaveBeenCalledTimes(1);
  });
  it("retires validation immediately on edits and discards late validation", async () => {
    const pending = deferred<ImportValidation>(); validate.mockReturnValueOnce(pending.promise);
    render(<ImportReview {...props} />); await loaded(); click("Validate data"); changeFormat();
    await act(async () => pending.resolve(validation));
    expect(screen.queryByText("Full dataset validation")).not.toBeInTheDocument(); expect(screen.getByLabelText("Date format")).toHaveValue("%d/%m/%Y"); expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled();
  });
  it("keeps new edits made during save and reconciles the persisted revision before another write", async () => {
    const pending = deferred<ImportConfiguration>(); save.mockReturnValueOnce(pending.promise);
    render(<ImportReview {...props} />); await loaded(); changeFormat(); click("Save mapping"); changeFormat("%m/%d/%Y");
    get.mockResolvedValue({ ...configuration, revision: 2, date_format: "%d/%m/%Y" });
    await act(async () => pending.resolve({ ...configuration, revision: 2, date_format: "%d/%m/%Y" }));
    expect(screen.getByLabelText("Date format")).toHaveValue("%m/%d/%Y"); expect(screen.getByRole("button", { name: "Save mapping" })).toBeDisabled(); click("Read saved mapping"); await screen.findByText(/Mapping save recovered/);
    expect(screen.getByLabelText("Date format")).toHaveValue("%m/%d/%Y"); expect(screen.getByRole("button", { name: "Save mapping" })).toBeEnabled();
  });
  it.each(["network", "conflict"])("recovers %s save by exact persisted comparison", async (kind) => {
    save.mockRejectedValueOnce(new ReportApiError(kind === "network" ? 0 : 409, kind === "network" ? "network_error" : "revision_conflict", "Read saved state.", true));
    render(<ImportReview {...props} />); await loaded(); changeFormat(); click("Save mapping"); await screen.findByText("Read saved state.");
    // The alert can render before the passive effect moves keyboard focus.
    await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
    get.mockResolvedValue({ ...configuration, revision: 2, date_format: "%d/%m/%Y" }); click("Read saved mapping");
    await screen.findByText(/Mapping save recovered/); expect(save).toHaveBeenCalledTimes(1); expect(screen.getByRole("button", { name: "Validate data" })).toBeEnabled();
  });
  it("requires explicit reload or reapply after a conflicting newer save and preserves edits through read failure", async () => {
    save.mockRejectedValueOnce(new ReportApiError(409, "revision_conflict", "Conflict.", false));
    render(<ImportReview {...props} />); await loaded(); changeFormat(); click("Save mapping"); await screen.findByText("Conflict.");
    get.mockRejectedValueOnce(new Error("secret failure")); click("Read saved mapping"); await screen.findByText("The request could not be completed. Try again.");
    expect(screen.getByLabelText("Date format")).toHaveValue("%d/%m/%Y");
    get.mockResolvedValue({ ...configuration, revision: 3, date_format: "%m/%d/%Y" }); click("Read saved mapping"); await screen.findByText(/Your edits are preserved/);
    click("Apply my mapping to current revision"); click("Save mapping"); await waitFor(() => expect(save).toHaveBeenCalledTimes(2)); expect(save.mock.calls[1][2].expected_revision).toBe(3);
  });
  it("replays a frozen confirmation after response loss, suppresses duplicate clicks, and never generates a replacement key", async () => {
    const pending = deferred<typeof confirmed>(); confirm.mockReturnValueOnce(pending.promise).mockResolvedValue(confirmed);
    render(<ImportReview {...props} />); await loaded(); await validated(); click("Confirm reviewed data"); click("Confirm reviewed data"); expect(confirm).toHaveBeenCalledTimes(1);
    await act(async () => pending.reject(new ReportApiError(0, "network_error", "Response lost.", true)));
    expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled(); get.mockResolvedValue({ ...configuration, confirmed_import: confirmed }); click("Retry unchanged confirmation"); await screen.findByText("Reviewed data confirmed");
    expect(confirm.mock.calls[1]).toEqual(confirm.mock.calls[0]);
  });
  it("keeps successful confirmation distinct from a failed refresh", async () => {
    refresh.mockRejectedValueOnce(new Error("network"));
    render(<ImportReview {...props} />); await loaded(); await validated(); click("Confirm reviewed data"); await screen.findByText(/Confirmation was accepted, but persisted state could not be refreshed/);
    expect(screen.getByText("Reviewed data confirmed")).toBeInTheDocument(); get.mockResolvedValue({ ...configuration, confirmed_import: confirmed }); click("Retry state refresh"); await waitFor(() => expect(screen.queryByText(/Confirmation was accepted, but persisted state/)).not.toBeInTheDocument()); expect(confirm).toHaveBeenCalledTimes(1);
  });
  it.each(["stale_input", "warning_acknowledgement_required", "revision_conflict", "idempotency_conflict"])("clears eligibility after server %s rejection", async (code) => {
    confirm.mockRejectedValue(new ReportApiError(409, code, "Review again.", false)); render(<ImportReview {...props} />); await loaded(); await validated(); click("Confirm reviewed data"); await screen.findByText("Review again.");
    expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled(); expect(screen.queryByText("Reviewed data confirmed")).not.toBeInTheDocument(); expect(screen.queryByRole("button", { name: "Retry unchanged confirmation" })).not.toBeInTheDocument();
  });
  it.each([401, 404])("clears inaccessible state for %s", async (status) => {
    get.mockRejectedValue(new ReportApiError(status, status === 401 ? "unauthenticated" : "resource_not_found", "Unavailable.", false)); render(<ImportReview {...props} />);
    await screen.findByText(status === 401 ? "Authentication required to review data." : "The requested source was not found."); expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
  it("discards old source and period responses while keeping unsaved settings", async () => {
    const pending = deferred<ImportValidation>(); validate.mockReturnValueOnce(pending.promise);
    const view = render(<ImportReview {...props} />); await loaded(); click("Validate data"); changeFormat();
    view.rerender(<ImportReview {...props} report={{ ...report, period: { ...report.period, end_date: "2026-02-28" } }} />);
    await act(async () => pending.resolve(validation)); await screen.findByText(/Saved revision 1/); expect(screen.getByLabelText("Date format")).toHaveValue("%d/%m/%Y"); expect(screen.queryByText("Full dataset validation")).not.toBeInTheDocument(); view.unmount();
  });
  it("invalidates a confirmation response when the source switches", async () => {
    const pending = deferred<typeof confirmed>(); confirm.mockReturnValueOnce(pending.promise);
    const view = render(<ImportReview key={source.id} {...props} />); await loaded(); await validated(); click("Confirm reviewed data");
    get.mockResolvedValue(null); view.rerender(<ImportReview key={report.id} {...props} source={{ ...source, id: report.id }} />); await screen.findByText(/No saved configuration/);
    await act(async () => pending.resolve(confirmed)); expect(screen.queryByText("Reviewed data confirmed")).not.toBeInTheDocument(); expect(refresh).not.toHaveBeenCalled();
  });
  it.each(["validation_response_too_large", "invalid_response"])("fails safely on %s validation without enabling confirmation", async (code) => {
    validate.mockRejectedValue(new ReportApiError(code === "invalid_response" ? 502 : 413, code, "Validation unavailable.", false)); render(<ImportReview {...props} />); await loaded(); click("Validate data"); await screen.findByText("Validation unavailable."); expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeDisabled(); expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});


it("offers explicit reload when an uncertain save did not change persisted state", async () => {
  save.mockRejectedValueOnce(new ReportApiError(0, "network_error", "Read saved state.", true));
  render(<ImportReview {...props} />); await loaded(); changeFormat(); click("Save mapping"); await screen.findByText("Read saved state.");
  click("Read saved mapping"); await screen.findByText(/Your edits are preserved/); expect(save).toHaveBeenCalledTimes(1);
  click("Reload saved mapping"); expect(screen.getByLabelText("Date format")).toHaveValue(""); expect(screen.getByRole("button", { name: "Save mapping" })).toBeDisabled();
});
it("uses a new confirmation key only after a new validation and suppresses validation double clicks", async () => {
  const pending = deferred<ImportValidation>(); validate.mockReturnValueOnce(pending.promise);
  render(<ImportReview {...props} />); await loaded(); click("Validate data"); click("Validate data"); expect(validate).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(validation)); confirm.mockRejectedValueOnce(new ReportApiError(409, "stale_input", "Review again.", false));
  click("Confirm reviewed data"); await screen.findByText("Review again.");
  const nextId = "77777777-7777-4777-8777-777777777777"; validate.mockResolvedValue({ ...validation, id: nextId }); confirm.mockResolvedValue({ ...confirmed, validation_id: nextId });
  await validated(); get.mockResolvedValue({ ...configuration, confirmed_import: { ...confirmed, validation_id: nextId } }); click("Confirm reviewed data"); await screen.findByText("Reviewed data confirmed");
  expect(confirm.mock.calls[1][3]).not.toBe(confirm.mock.calls[0][3]); expect(confirm.mock.calls[1][2].validation_id).toBe(nextId);
});
it("discards an older source validation after a new source validation completes", async () => {
  const old = deferred<ImportValidation>(); validate.mockReturnValueOnce(old.promise);
  const view = render(<ImportReview key={source.id} {...props} />); await loaded(); click("Validate data");
  const newSource = { ...source, id: report.id }, newReport = { ...report, current_source_id: report.id };
  get.mockResolvedValue({ ...configuration, source_id: newSource.id }); validate.mockResolvedValue({ ...validation, source_id: newSource.id });
  view.rerender(<ImportReview key={newSource.id} {...props} report={newReport} source={newSource} />); await loaded(); await validated();
  await act(async () => old.resolve({ ...validation, normalized_preview: null, preview_identity: null, error_count: 1, confirmation_blocked: true, issues: [issue("invalid_count", "error")] }));
  expect(screen.queryByText("error: invalid_count")).not.toBeInTheDocument(); expect(screen.getByRole("button", { name: "Confirm reviewed data" })).toBeEnabled();
});
