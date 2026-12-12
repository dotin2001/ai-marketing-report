import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationPanel } from "@/app/reports/[reportId]/analysis/conversation-panel";
import { ConversationResults } from "@/app/reports/[reportId]/analysis/conversation-result";
import { freezeConversation, mergeConversation, mergeTurn } from "@/lib/conversation-state";
import { ReportApiError } from "@/lib/api-client";
import { alpha, beta, conversation, dataset, datasetId, questionId, readyReport, receipt, result, stepId, turn, turnId } from "./conversation-fixtures";
vi.mock("@/lib/reports-api", async original => ({ ...await original<typeof import("@/lib/reports-api")>(), getReport: vi.fn() }));
vi.mock("@/lib/conversation-api", async original => ({ ...await original<typeof import("@/lib/conversation-api")>(), getConversation: vi.fn(), getConversationDataset: vi.fn(), getMessages: vi.fn(), getTurn: vi.fn(), getChoices: vi.fn(), sendConversation: vi.fn() }));
const api = await import("@/lib/conversation-api"), reports = await import("@/lib/reports-api");
const read = vi.mocked(api.getConversation), detail = vi.mocked(api.getTurn), messages = vi.mocked(api.getMessages), choices = vi.mocked(api.getChoices), send = vi.mocked(api.sendConversation), getDataset = vi.mocked(api.getConversationDataset), getReport = vi.mocked(reports.getReport);
const empty = { data: [], page: { limit: 25, has_more: false, next_cursor: null } };
async function loaded() { await waitFor(() => expect(screen.queryByText("Loading conversation…")).not.toBeInTheDocument()); await waitFor(() => expect(screen.getByRole("button", { name: "Refresh conversation" })).toBeEnabled()); }
async function flush() { await act(async () => { for (let n = 0; n < 35; n++) await Promise.resolve(); }); }
beforeEach(() => { vi.resetAllMocks(); getReport.mockResolvedValue(readyReport); read.mockResolvedValue(conversation()); messages.mockResolvedValue(empty); getDataset.mockResolvedValue(dataset); send.mockResolvedValue(receipt); choices.mockResolvedValue({ data: [{ id: alpha, label: "Alpha" }, { id: beta, label: "Beta" }], page: empty.page }); Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" }); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("conversation UI", () => {
  it("reads on mount and requires explicit complete objective selection", async () => {
    const objective = "Full selected objective\r\nwith Unicode: chiến dịch";
    getReport.mockResolvedValue({ ...readyReport, objectives: ["Another complete objective", objective] });
    render(<ConversationPanel reportId={readyReport.id} />); await loaded();
    const submit = screen.getByRole("button", { name: "Analyze selected objective" });
    expect(submit).toBeDisabled(); expect(send).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Choose one complete objective"), { target: { value: "1" } });
    expect(submit).toBeEnabled(); fireEvent.click(submit);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    const command = send.mock.calls[0][0];
    expect(command.command.kind).toBe("create"); expect(command.command.body).toMatchObject({ request: objective, dataset_id: datasetId, canonical_data_identity: dataset.canonical_data_identity });
  });
  it("accepts only a complete paged clarification set on the same turn", async () => {
    const awaiting = turn("awaiting_answer"); read.mockResolvedValue(conversation(awaiting, 2)); detail.mockResolvedValue(awaiting);
    choices.mockResolvedValueOnce({ data: [{ id: alpha, label: "Alpha" }], page: { ...empty.page, has_more: true, next_cursor: "next" } }).mockResolvedValueOnce({ data: [{ id: beta, label: "Beta" }], page: empty.page });
    render(<ConversationPanel reportId={readyReport.id} />); await loaded();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Alpha" }));
    expect(screen.getByRole("button", { name: "Submit all answers" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "More choices" }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Beta" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit all answers" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0].command).toEqual({ kind: "answers", turnId, body: { expected_conversation_revision: 2, expected_turn_revision: 2, question_set_id: stepId, question_set_revision: 1, answers: [{ question_id: questionId, value: { kind: "multi_choice", choice_ids: [alpha, beta] } }] } });
  });
  it("preserves unsent text and reuses the frozen request on explicit uncertain retry", async () => {
    read.mockResolvedValue(conversation(null, 2));
    send.mockRejectedValueOnce(new ReportApiError(0, "network_error", "private", true)).mockResolvedValueOnce(receipt);
    render(<ConversationPanel reportId={readyReport.id} />); await loaded();
    const input = screen.getByLabelText("Follow-up analysis request"); fireEvent.change(input, { target: { value: "Compare by week" } }); fireEvent.click(screen.getByRole("button", { name: "Send follow-up" }));
    await screen.findByText(/The send outcome is uncertain/); await loaded();
    expect(input).toHaveValue("Compare by week"); const frozen = send.mock.calls[0][0];
    fireEvent.click(screen.getByRole("button", { name: "Refresh conversation" })); await loaded();
    expect(send).toHaveBeenCalledTimes(1); fireEvent.click(screen.getByRole("button", { name: "Resend original conversation request" }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2)); expect(send.mock.calls[1][0]).toEqual(frozen);
    expect(screen.queryByText("private")).not.toBeInTheDocument();
  });
  it("does not resubmit after remount or focus", async () => {
    read.mockResolvedValue(conversation(null, 2)); const first = render(<ConversationPanel reportId={readyReport.id} />); await loaded();
    fireEvent.change(screen.getByLabelText("Follow-up analysis request"), { target: { value: "Keep unsent text" } }); fireEvent.focus(window); await loaded();
    expect(screen.getByLabelText("Follow-up analysis request")).toHaveValue("Keep unsent text"); first.unmount();
    render(<ConversationPanel reportId={readyReport.id} />); await loaded(); expect(send).not.toHaveBeenCalled();
  });
  it("polls processing status without overwriting sibling edits or stealing focus", async () => {
    vi.useFakeTimers(); const processing = turn(); read.mockResolvedValue(conversation(processing, 1)); detail.mockResolvedValue(processing);
    render(<><input aria-label="Unsaved editor note" defaultValue="Keep me" /><ConversationPanel reportId={readyReport.id} /></>); await flush();
    const note = screen.getByLabelText("Unsaved editor note"); fireEvent.change(note, { target: { value: "Still editing" } }); note.focus();
    const completed = turn("completed"); completed.steps[0].result = result(); read.mockResolvedValue({ ...conversation(null, 2), latest_context_turn_id: turnId }); detail.mockResolvedValue(completed);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); }); await flush();
    expect(note).toHaveFocus(); expect(note).toHaveValue("Still editing"); expect(screen.getByLabelText("Follow-up analysis request")).toBeInTheDocument();
    const calls = read.mock.calls.length; await act(async () => { await vi.advanceTimersByTimeAsync(10000); }); expect(read.mock.calls.length).toBe(calls);
  });
  it("blocks unconfirmed replacement and continues old intent only after new confirmation", async () => {
    const historical = turn("stale"), nextId = "90909090-9090-4090-8090-909090909090";
    read.mockResolvedValue({ ...conversation(null, 3), readiness: "needs_data_review", current_dataset_id: null }); detail.mockResolvedValue(historical);
    const view = render(<ConversationPanel reportId={readyReport.id} continuationTurnId={turnId} />); await loaded(); expect(screen.getByRole("button", { name: "Continue request with this dataset" })).toBeDisabled();
    view.unmount(); getReport.mockResolvedValue({ ...readyReport, current_dataset_id: nextId }); read.mockResolvedValue({ ...conversation(null, 3), current_dataset_id: nextId }); getDataset.mockResolvedValue({ ...dataset, id: nextId, canonical_data_identity: "c".repeat(64) });
    render(<ConversationPanel reportId={readyReport.id} continuationTurnId={turnId} />); await loaded();
    expect(send).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button", { name: "Continue request with this dataset" })); await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0].command).toEqual({ kind: "create", body: { expected_conversation_revision: 3, expected_draft_revision: readyReport.active_draft.revision, dataset_id: nextId, canonical_data_identity: "c".repeat(64), request: historical.request } });
  });
  it("clears protected views after authentication failure", async () => {
    read.mockRejectedValue(new ReportApiError(401, "unauthenticated", "private", false)); render(<ConversationPanel reportId={readyReport.id} />);
    await screen.findByText("Sign in to view this conversation."); expect(send).not.toHaveBeenCalled(); expect(screen.queryByLabelText("Accepted conversation history")).not.toBeInTheDocument();
  });
});

describe("deterministic results and state boundaries", () => {
  it("shows exact cells, provenance, partial weeks and escaped narrative", () => {
    const computed = result(); computed.narrative!.summary[0].content = "<img src=x onerror=alert()>";
    render(<ConversationResults result={computed} historical />);
    expect(screen.getByRole("cell", { name: "1.8181818181818181818181818181818181818 percent" })).toBeInTheDocument(); expect(screen.getByLabelText("KPI highlights from current result rows")).toHaveTextContent("1.8181818181818181818181818181818181818 percent"); expect(screen.getByText("Partial week")).toBeInTheDocument(); expect(screen.getByText(/Historical dataset/)).toBeInTheDocument(); expect(screen.getByText("<img src=x onerror=alert()>")).toBeInTheDocument(); expect(document.querySelector("img")).toBeNull();
    expect(screen.getByRole("img")).toHaveAccessibleName(/exact values in the results table/); expect(screen.queryByRole("button", { name: /Save version|Export/ })).not.toBeInTheDocument();
  });
  it("freezes nested answers and ignores stale conversation/job reads", () => {
    const body = { expected_conversation_revision: 2, expected_turn_revision: 2, question_set_id: stepId, question_set_revision: 1, answers: [{ question_id: questionId, value: { kind: "multi_choice" as const, choice_ids: [alpha, beta] } }] };
    const frozen = freezeConversation(readyReport.id, datasetId, { kind: "answers", turnId, body }); body.answers[0].value.choice_ids.pop();
    expect(frozen.command.body).toMatchObject({ answers: [{ value: { choice_ids: [alpha, beta] } }] });
    expect(mergeConversation(conversation(null, 3), conversation(null, 2)).revision).toBe(3);
    const running = turn(); running.steps[0].job.state = "running"; running.steps[0].job.attempts[0].state = "running";
    expect(mergeTurn(running, turn())).toBe(running);
  });
  it("rejects foreign results and invented available values at the API boundary", () => {
    const completed = turn("completed"); completed.steps[0].result = result(); expect(api.parseTurn(completed, readyReport.id, turnId).id).toBe(turnId);
    const foreign = structuredClone(completed); foreign.steps[0].result!.cells[0].dataset_id = alpha;
    expect(() => api.parseTurn(foreign, readyReport.id, turnId)).toThrow();
    const invalid = structuredClone(completed); Object.assign(invalid.steps[0].result!.cells[0].outcome, { value: "Infinity" }); expect(() => api.parseTurn(invalid, readyReport.id, turnId)).toThrow();
  });
});
