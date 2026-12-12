"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { SignInLink } from "@/components/sign-in-link";
import { ReportApiError } from "@/lib/api-client";
import { getReport, type ReportDetail } from "@/lib/reports-api";
import type { Dataset } from "@/lib/editor-api";
import { conversationError, getConversation, getConversationDataset, getMessages, getTurn, sendConversation, type AnswerValue, type Command, type Conversation, type FrozenCommand, type Message, type Question, type Turn } from "@/lib/conversation-api";
import { freezeConversation, mergeConversation, mergeTurn } from "@/lib/conversation-state";
import { ConversationResults } from "./conversation-result";
import { ConversationQuestion } from "./conversation-question";

const action = "inline-flex min-h-11 items-center justify-center rounded-xl border border-neutral-300 px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50";
interface Snapshot { report: ReportDetail; conversation: Conversation; dataset: Dataset | null; messages: Message[]; cursor: string | null; historyStart?: string; turns: Record<string, Turn> }
function validAnswer(question: Question, value: AnswerValue | undefined): boolean { if (!value || value.kind !== question.answer_kind) return false; if (value.kind === "single_choice") return !!value.choice_id; if (value.kind === "multi_choice") return value.choice_ids.length >= question.minimum_selections && value.choice_ids.length <= question.maximum_selections; if (value.kind === "date_range") return !!value.start && !!value.end && value.start <= value.end; return !!value.text.trim() && [...value.text.trim()].length <= 2000; }

export function ConversationPanel({ reportId, continuationTurnId }: { reportId: string; continuationTurnId?: string }) { return <Controller key={reportId} reportId={reportId} continuationTurnId={continuationTurnId} />; }
function Controller({ reportId, continuationTurnId }: { reportId: string; continuationTurnId?: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null), [phase, setPhase] = useState<"loading" | "ready" | "auth" | "missing" | "error">("loading");
  const [readError, setReadError] = useState(""), [actionError, setActionError] = useState(""), [notice, setNotice] = useState("");
  const [composer, setComposer] = useState(""), [objective, setObjective] = useState(""), [answers, setAnswers] = useState<Record<string, AnswerValue>>({});
  const [pending, setPending] = useState<FrozenCommand | null>(null), [sending, setSending] = useState(false), [reading, setReading] = useState(false);
  const mounted = useRef(false), generation = useRef(0), reads = useRef(0), tail = useRef<Promise<void>>(Promise.resolve()), latest = useRef<Snapshot | null>(null), mutation = useRef(false), denied = useRef(false), focusQuestion = useRef(false);
  const errorRef = useRef<HTMLDivElement>(null), questionRef = useRef<HTMLHeadingElement>(null), panelRef = useRef<HTMLElement>(null);
  const remember = (value: FrozenCommand | null) => { setPending(value); };
  const recover = useCallback((more = false) => {
    const token = ++reads.current, epoch = generation.current;
    const live = () => mounted.current && epoch === generation.current && token === reads.current;
    const work = async () => {
      if (!live() || denied.current) return;
      setReading(true);
      try {
        const before = latest.current;
        const historyStart = more ? before?.cursor ?? undefined : before?.historyStart;
        const [report, conversation, history] = await Promise.all([getReport(reportId), getConversation(reportId), getMessages(reportId, historyStart)]);
        if (!live()) return;
        if (report.id !== reportId || (conversation.readiness === "ready" && conversation.current_dataset_id !== report.current_dataset_id)) throw new Error("stale read");
        const ids = [...new Set([...history.data.map(message => message.turn_id), ...Object.values(before?.turns ?? {}).filter(turn => turn.status === "processing" || turn.status === "awaiting_answer").map(turn => turn.id), ...(conversation.active_turn ? [conversation.active_turn.id] : []), ...(conversation.latest_context_turn_id ? [conversation.latest_context_turn_id] : []), ...(continuationTurnId ? [continuationTurnId] : [])])];
        const [dataset, turns] = await Promise.all([conversation.readiness === "ready" ? getConversationDataset(report) : Promise.resolve(null), Promise.all(ids.map(id => getTurn(reportId, id)))]);
        if (!live()) return;
        const known = latest.current;
        if (known && known.conversation.revision > conversation.revision) return;
        const turnMap = { ...known?.turns };
        for (const turn of turns) turnMap[turn.id] = mergeTurn(turnMap[turn.id], turn);
        const messages = [...known?.messages ?? [], ...history.data];
        const unique = [...new Map(messages.map(message => [message.id, message])).values()].sort((a, b) => a.ordinal - b.ordinal);
        let confirmedConversation = conversation;
        const activeDetail = conversation.active_turn ? turnMap[conversation.active_turn.id] : undefined;
        if (activeDetail && (activeDetail.revision !== conversation.active_turn?.revision || activeDetail.status !== conversation.active_turn?.status)) {
          confirmedConversation = await getConversation(reportId);
          if (!live()) return;
          if (confirmedConversation.current_dataset_id !== conversation.current_dataset_id || confirmedConversation.revision < conversation.revision) throw new Error("changed read");
        }
        const next = { report, conversation: mergeConversation(known?.conversation ?? null, confirmedConversation), dataset, messages: unique, cursor: history.page.next_cursor, historyStart, turns: turnMap };
        latest.current = next; setSnapshot(next); setPhase("ready"); setReadError("");
      } catch (cause) {
        if (!live()) return;
        if (cause instanceof ReportApiError && (cause.status === 401 || cause.status === 404)) { denied.current = true; latest.current = null; setSnapshot(null); setPhase(cause.status === 401 ? "auth" : "missing"); }
        else { setReadError(conversationError(cause)); if (!latest.current) setPhase("error"); }
      } finally { if (live()) setReading(false); }
    };
    const queued = tail.current.then(work, work); tail.current = queued.catch(() => {}); return queued;
  }, [reportId, continuationTurnId]);
  useEffect(() => { mounted.current = true; void Promise.resolve().then(() => { if (mounted.current) void recover(); }); return () => { mounted.current = false; }; }, [recover]);
  const current = snapshot?.conversation.active_turn ? snapshot.turns[snapshot.conversation.active_turn.id] : null;
  useEffect(() => {
    if (current?.status !== "processing" || readError || pending || reading || phase !== "ready") return;
    const timer = setTimeout(() => { if (document.visibilityState !== "hidden") void recover(); }, 2000);
    return () => clearTimeout(timer);
  }, [current, readError, pending, reading, phase, recover]);
  useEffect(() => { const resume = () => { if (!denied.current && !mutation.current && document.visibilityState !== "hidden") void recover(); }; window.addEventListener("focus", resume); document.addEventListener("visibilitychange", resume); return () => { window.removeEventListener("focus", resume); document.removeEventListener("visibilitychange", resume); }; }, [recover]);
  useEffect(() => { if (current?.status === "awaiting_answer" && focusQuestion.current && (document.activeElement === document.body || panelRef.current?.contains(document.activeElement))) { focusQuestion.current = false; questionRef.current?.focus(); } }, [current?.status, current?.question_set_id]);
  async function send(frozen: FrozenCommand) {
    if (mutation.current || !mounted.current || denied.current) return;
    mutation.current = true; const epoch = ++generation.current; setSending(true); setActionError(""); setNotice(""); remember(frozen);
    try {
      await sendConversation(frozen);
      if (!mounted.current || generation.current !== epoch) return;
      remember(null); setNotice("Conversation request accepted."); focusQuestion.current = true;
      if (frozen.command.kind === "create" && frozen.command.body.request === composer.trim()) setComposer("");
    } catch (cause) {
      if (!mounted.current || generation.current !== epoch) return;
      setActionError(cause instanceof ReportApiError && [400, 409, 422].includes(cause.status) ? conversationError(cause) : "The send outcome is uncertain. Refresh status, then explicitly resend the original request with its original key.");
      if (cause instanceof ReportApiError && [400, 409, 422].includes(cause.status)) remember(null);
      if (cause instanceof ReportApiError && [401, 404].includes(cause.status)) { denied.current = true; latest.current = null; setSnapshot(null); setPhase(cause.status === 401 ? "auth" : "missing"); }
      queueMicrotask(() => errorRef.current?.focus());
    } finally { mutation.current = false; if (mounted.current && generation.current === epoch) { setSending(false); if (!denied.current) void recover(); } }
  }
  const frozenSend = (command: Command) => { if (!snapshot?.dataset) return; void send(freezeConversation(reportId, snapshot.dataset.id, command)); };
  const ready = phase === "ready" && snapshot?.conversation.readiness === "ready" && !!snapshot.dataset;
  const locked = !ready || sending || reading || !!pending || !!readError;
  const first = snapshot?.conversation.revision === 0;
  const initial = snapshot?.report.objectives.length === 1 ? snapshot.report.objectives[0] : objective;
  const step = current?.steps.find(step => step.id === current.latest_step_id);
  const outstanding = current?.status === "awaiting_answer" ? step?.questions ?? [] : [];
  const continuation = continuationTurnId ? snapshot?.turns[continuationTurnId] : null;
  const oldDataset = (turn: Turn) => turn.dataset_id !== snapshot?.conversation.current_dataset_id;
  const replacementIntent = current?.id ?? continuation?.id ?? snapshot?.conversation.latest_context_turn_id ?? Object.values(snapshot?.turns ?? {}).sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1)?.id;
  const replaceHref = `/reports/${encodeURIComponent(reportId)}/import?returnTo=analysis${replacementIntent ? `&intentTurn=${encodeURIComponent(replacementIntent)}` : ""}`;
  const stateText = sending ? "Sending conversation request…" : pending ? "Conversation send needs confirmation" : current ? current.status === "processing" ? `Conversation ${step?.job.state ?? "processing"}` : `Conversation ${current.status.replaceAll("_", " ")}` : snapshot?.conversation.readiness === "needs_data_review" ? "Conversation needs data review" : "Conversation ready";
  const revisions = current && snapshot ? { expected_conversation_revision: snapshot.conversation.revision, expected_turn_revision: current.revision } : null;
  function create(request: string) { if (!snapshot?.dataset || !request.trim() || [...request.trim()].length > 2000 || current) return; frozenSend({ kind: "create", body: { expected_conversation_revision: snapshot.conversation.revision, expected_draft_revision: snapshot.report.active_draft.revision, dataset_id: snapshot.dataset.id, canonical_data_identity: snapshot.dataset.canonical_data_identity, request: request.trim() } }); }
  return <section ref={panelRef} className="mt-7 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm sm:p-8" aria-labelledby="conversation-heading">
    <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-emerald-800">Ask about your confirmed data</p><h2 id="conversation-heading" className="mt-2 text-2xl font-semibold">Analysis conversation</h2><p className="mt-2 text-sm text-neutral-600">Ask, clarify and compare. Results stay with their dataset in this report.</p></div>{phase === "ready" && <Link className={action} href={replaceHref}>Replace CSV</Link>}</div>
    {phase === "loading" && <p role="status" className="mt-5">Loading conversation…</p>}
    {phase === "auth" && <p role="alert" className="mt-5">Sign in to view this conversation.<SignInLink returnTo={`/reports/${reportId}/analysis`} /></p>}
    {phase === "missing" && <p role="alert" className="mt-5">This report or conversation was not found.</p>}
    {readError && <p role="status" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4">{readError}</p>}
    {phase !== "auth" && phase !== "missing" && <button type="button" className={`${action} mt-4`} disabled={sending || reading} onClick={() => void recover()}>Refresh conversation</button>}
    {phase === "ready" && snapshot && <>
      <p role="status" aria-live="polite" className="mt-4 text-sm font-semibold">{stateText}{notice ? ` · ${notice}` : ""}</p>
      <p className="mt-2 break-all text-xs text-neutral-600">Session {reportId} · {snapshot.conversation.current_dataset_id ? `Dataset ${snapshot.conversation.current_dataset_id}` : "No current confirmed dataset"}</p>
      {!ready && <div className="mt-5 rounded-xl border border-amber-300 bg-amber-50 p-4"><p>Validate and explicitly confirm the current CSV before sending analysis requests. Earlier results remain tied to their original data.</p><Link className={`${action} mt-3`} href={replaceHref}>Review current CSV</Link></div>}
      {snapshot.messages.length > 0 && <ol className="mt-6 space-y-3" aria-label="Accepted conversation history">{snapshot.messages.map(message => <li key={message.id} className={`rounded-xl border p-4 ${message.role === "user" ? "border-neutral-200 bg-neutral-50" : "border-emerald-100"}`}><p className="text-xs font-semibold uppercase text-neutral-600">{message.role} · {message.kind}</p><p className="mt-2 whitespace-pre-wrap break-words text-sm">{message.content}</p></li>)}</ol>}
      {snapshot.cursor && <button className={`${action} mt-3`} disabled={reading} onClick={() => void recover(true)}>Load more conversation history</button>}
      {Object.values(snapshot.turns).sort((a, b) => a.created_at.localeCompare(b.created_at)).map(turn => <article key={turn.id} className="mt-5 border-t border-neutral-200 pt-4" aria-label="Analysis turn"><h3 className="whitespace-pre-wrap break-words font-semibold">{turn.request}</h3><p className="mt-1 text-xs">{turn.status.replaceAll("_", " ")} · {oldDataset(turn) ? "Historical dataset" : "Current dataset"} · {turn.dataset_id}</p>{turn.steps.map(item => item.result ? <ConversationResults key={item.result.id} result={item.result} historical={oldDataset(turn)} /> : null)}{turn.status === "stale" && <p className="mt-3 text-sm">This request or question set uses changed inputs. Its old choices cannot be submitted.</p>}{turn.status === "failed" && <div className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-4"><p>{turn.steps.at(-1)?.job.failure?.message ?? "Conversation analysis failed."} Attempt {turn.steps.at(-1)?.job.attempt_count} of 3.</p><button className={`${action} mt-3`} disabled={locked || !!current || oldDataset(turn) || !turn.steps.at(-1)?.job.failure?.retryable} onClick={() => { const item = turn.steps.at(-1); if (item) frozenSend({ kind: "retry", turnId: turn.id, body: { expected_conversation_revision: snapshot.conversation.revision, expected_turn_revision: turn.revision, step_id: item.id, expected_attempt_count: item.job.attempt_count } }); }}>Retry conversation analysis</button></div>}</article>)}
      {current?.status === "awaiting_answer" && revisions && <form className="mt-6" onSubmit={event => { event.preventDefault(); if (!current.question_set_id || current.question_set_revision === null || !outstanding.every(question => validAnswer(question, answers[question.id]))) return; frozenSend({ kind: "answers", turnId: current.id, body: { ...revisions, question_set_id: current.question_set_id, question_set_revision: current.question_set_revision, answers: outstanding.map(question => ({ question_id: question.id, value: answers[question.id] })) } }); }}><h3 ref={questionRef} tabIndex={-1} className="text-lg font-semibold focus-visible:outline-2">Clarify this request</h3>{outstanding.map(question => <ConversationQuestion key={question.id} reportId={reportId} turnId={current.id} question={question} value={answers[question.id]} onChange={value => setAnswers(before => ({ ...before, [question.id]: value }))} disabled={locked} />)}<div className="mt-4 flex flex-wrap gap-3"><button className={`${action} bg-[var(--accent)] text-white`} disabled={locked || !outstanding.every(question => validAnswer(question, answers[question.id]))}>Submit all answers</button><button type="button" className={action} disabled={locked} onClick={() => frozenSend({ kind: "abandon", turnId: current.id, body: revisions })}>Abandon clarification</button></div></form>}
      {!current && <form className="mt-6 space-y-3 border-t border-neutral-200 pt-5" onSubmit={event => { event.preventDefault(); create(first ? initial ?? "" : composer); }}>{first ? <><h3 className="font-semibold">Start with a saved objective</h3>{snapshot.report.objectives.length > 1 ? <label className="block text-sm">Choose one complete objective<select className="mt-2 min-h-11 w-full rounded-xl border border-neutral-300 bg-white p-3" value={snapshot.report.objectives.includes(objective) ? String(snapshot.report.objectives.indexOf(objective)) : ""} onChange={event => setObjective(event.target.value === "" ? "" : snapshot.report.objectives[Number(event.target.value)])} disabled={locked}><option value="">Select an objective</option>{snapshot.report.objectives.map((text, index) => <option key={index} value={String(index)}>{text}</option>)}</select></label> : null}<p className="whitespace-pre-wrap break-words rounded-xl bg-neutral-50 p-4 text-sm">{initial || "Select an existing objective; it will be submitted in full."}</p></> : <label className="block text-sm font-semibold">Follow-up analysis request<textarea className="mt-2 min-h-28 w-full rounded-xl border border-neutral-300 bg-white p-3 font-normal focus-visible:outline-2 focus-visible:outline-[var(--accent)]" maxLength={4000} value={composer} onChange={event => setComposer(event.target.value)} disabled={locked} /></label>}<button className={`${action} bg-[var(--accent)] text-white`} disabled={locked || !(first ? initial && snapshot.report.objectives.includes(initial) : composer.trim() && [...composer.trim()].length <= 2000)}>{first ? "Analyze selected objective" : "Send follow-up"}</button></form>}
      {continuation && oldDataset(continuation) && !current && <div className="mt-4 rounded-xl border border-emerald-300 p-4"><p className="whitespace-pre-wrap text-sm">Continue this intent against the newly confirmed dataset: {continuation.request}</p><button className={`${action} mt-3`} disabled={locked} onClick={() => create(continuation.request)}>Continue request with this dataset</button><p className="mt-2 text-xs">Starts a new turn. Old answers and campaign choices are not copied.</p></div>}
    </>}
    {actionError && <div ref={errorRef} role="alert" tabIndex={-1} className="mt-4 rounded-xl border border-red-300 bg-red-50 p-4 outline-none focus-visible:ring-2">{actionError}</div>}
    {pending && <div className="mt-4 flex flex-wrap gap-3"><button type="button" className={action} disabled={sending || reading || !ready || pending.datasetId !== snapshot?.dataset?.id || (pending.command.kind === "create" && pending.command.body.expected_draft_revision !== snapshot?.report.active_draft.revision)} onClick={() => void send(pending)}>Resend original conversation request</button><button type="button" className={action} disabled={sending} onClick={() => { remember(null); setActionError(""); void recover(); }}>Leave unresolved conversation request</button></div>}
  </section>;
}
