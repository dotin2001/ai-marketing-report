import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ReportListing } from "@/app/report-listing";
import { ReportApiError, type ReportDetail } from "@/lib/reports-api";

vi.mock("@/lib/reports-api", async original => ({ ...await original<typeof import("@/lib/reports-api")>(), listReports: vi.fn(), getReport: vi.fn(), removeReport: vi.fn() }));
vi.mock("@/app/session-controls", () => ({ SessionControls: () => null }));
const api = await import("@/lib/reports-api");
const report = { id: "11111111-1111-4111-8111-111111111111", name: "Campaign performance", period: { start_date: "2026-01-01", end_date: "2026-01-31" }, stage: "created", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
const other = { ...report, id: "22222222-2222-4222-8222-222222222222", name: "Keep this report" };
const page = (data = [report, other], next: string | null = null) => ({ data, page: { limit: 25, has_more: next !== null, next_cursor: next } });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }

beforeEach(() => {
  vi.mocked(api.listReports).mockReset().mockResolvedValue(page());
  vi.mocked(api.getReport).mockReset();
  vi.mocked(api.removeReport).mockReset().mockResolvedValue({ report_id: report.id, removed: true });
  // jsdom has no native modal implementation. Real focus containment/Escape is also checked in Chromium.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
async function open() {
  const trigger = await screen.findByRole("button", { name: `Remove report ${report.name}` });
  fireEvent.click(trigger);
  return { trigger, dialog: screen.getByRole("dialog", { name: `Remove report “${report.name}”?` }) };
}
it("focuses Cancel, traps Tab, and cancels or escapes without sending a mutation", async () => {
  render(<ReportListing />);
  const { trigger, dialog } = await open();
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  const confirm = within(dialog).getByRole("button", { name: "Remove report" });
  expect(cancel).toHaveFocus();
  fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true }); expect(confirm).toHaveFocus();
  fireEvent.keyDown(confirm, { key: "Tab" }); expect(cancel).toHaveFocus();
  expect(dialog).toHaveTextContent(/retained/); expect(dialog).toHaveTextContent(/no restore action/);
  fireEvent.click(cancel);
  await waitFor(() => expect(trigger).toHaveFocus());
  await open();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(api.removeReport).not.toHaveBeenCalled();
});
it("prevents duplicate confirmations, removes only acknowledged report and focuses next action", async () => {
  const pending = deferred<{ report_id: string; removed: true }>();
  vi.mocked(api.removeReport).mockReturnValue(pending.promise);
  render(<ReportListing />);
  const { dialog } = await open();
  const confirm = within(dialog).getByRole("button", { name: "Remove report" });
  fireEvent.click(confirm); fireEvent.click(confirm);
  expect(api.removeReport).toHaveBeenCalledTimes(1);
  expect(dialog).toHaveTextContent("Removing report…");
  expect(screen.getByRole("heading", { name: report.name })).toBeInTheDocument();
  await act(async () => pending.resolve({ report_id: report.id, removed: true }));
  expect(screen.queryByRole("heading", { name: report.name })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: other.name })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole("button", { name: `Remove report ${other.name}` })).toHaveFocus());
  expect(screen.getByRole("status")).toHaveTextContent(/removed from your workspace/);
});
it("shows empty state and heading focus after the last removal", async () => {
  vi.mocked(api.listReports).mockResolvedValue(page([report]));
  render(<ReportListing />); const { dialog } = await open();
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove report" }));
  await screen.findByRole("heading", { name: "No reports yet" });
  await waitFor(() => expect(screen.getByRole("heading", { name: "Your reports" })).toHaveFocus());
});
it("keeps an uncertain intent/key through cancel and explicit retry without replay on remount", async () => {
  vi.mocked(api.removeReport).mockRejectedValueOnce(new ReportApiError(0, "network_error", "Lost response", true));
  const mounted = render(<ReportListing />); const { dialog } = await open();
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove report" }));
  await screen.findByText(/Removal outcome is uncertain/);
  const key = vi.mocked(api.removeReport).mock.calls[0][1];
  expect(screen.getByRole("heading", { name: report.name })).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  const reopened = await open();
  fireEvent.click(within(reopened.dialog).getByRole("button", { name: "Retry removal" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(api.removeReport).toHaveBeenNthCalledWith(2, report.id, key);
  mounted.unmount(); render(<ReportListing />);
  await screen.findByRole("heading", { name: report.name });
  expect(api.removeReport).toHaveBeenCalledTimes(2);
});
it.each([[409, "invalid_state", "Wait for analysis and PDF jobs to finish"], [403, "forbidden", "Sign in again"], [401, "unauthenticated", "Authentication is required"], [404, "resource_not_found", "unavailable"]])("retains the card after %s and never treats 404 as acknowledgement", async (status, code, message) => {
  vi.mocked(api.removeReport).mockRejectedValue(new ReportApiError(Number(status), String(code), String(message), false));
  render(<ReportListing />); const { dialog } = await open();
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove report" }));
  await screen.findByRole("alert");
  expect(screen.getByRole("heading", { name: report.name })).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Retry removal" })).toBeEnabled();
  expect(api.removeReport).toHaveBeenCalledTimes(1);
});
it("filters a late page and created highlight after acknowledgement", async () => {
  const later = deferred<ReturnType<typeof page>>();
  const highlight = deferred<ReportDetail>();
  vi.mocked(api.listReports).mockResolvedValueOnce(page([report], "next")).mockReturnValueOnce(later.promise);
  vi.mocked(api.getReport).mockReturnValue(highlight.promise);
  render(<ReportListing createdId={report.id} />);
  await screen.findByRole("heading", { name: report.name });
  fireEvent.click(screen.getByRole("button", { name: "Load more reports" }));
  const { dialog } = await open(); fireEvent.click(within(dialog).getByRole("button", { name: "Remove report" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  await act(async () => { later.resolve(page([report, other])); highlight.resolve({ ...report, objectives: ["Growth"], active_draft: { id: other.id, revision: 1 }, current_source_id: null, current_dataset_id: null, current_metric_result_set_id: null, current_analysis_result_id: null }); });
  expect(screen.queryByRole("heading", { name: report.name })).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: other.name })).toBeInTheDocument();
});
