"use client";
import { useEffect, useRef, useState } from "react";
import { getChoices, conversationError, type AnswerValue, type Question } from "@/lib/conversation-api";

const control = "min-h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50";
export function ConversationQuestion({ reportId, turnId, question, value, onChange, disabled }: { reportId: string; turnId: string; question: Question; value: AnswerValue | undefined; onChange: (value: AnswerValue) => void; disabled: boolean }) {
  const [choices, setChoices] = useState<{ id: string; label: string }[]>([]), [cursor, setCursor] = useState<string | null>(null), [search, setSearch] = useState(""), [error, setError] = useState(""), [loading, setLoading] = useState(false);
  const sequence = useRef(0), mounted = useRef(false);
  const choiceKind = question.answer_kind === "single_choice" || question.answer_kind === "multi_choice";
  async function load(append: boolean, term: string) { const token = ++sequence.current; setLoading(true); try { const result = await getChoices(reportId, turnId, question.id, append ? cursor ?? undefined : undefined, term); if (!mounted.current || token !== sequence.current) return; setChoices(old => append ? [...old, ...result.data.filter(item => !old.some(choice => choice.id === item.id))] : result.data); setCursor(result.page.next_cursor); setError(""); } catch (cause) { if (mounted.current && token === sequence.current) setError(conversationError(cause)); } finally { if (mounted.current && token === sequence.current) setLoading(false); } }
  useEffect(() => {
    mounted.current = true;
    let live = true;
    const token = ++sequence.current;
    if (choiceKind) void Promise.resolve().then(async () => {
      if (!live) return;
      setLoading(true);
      try {
        const result = await getChoices(reportId, turnId, question.id);
        if (!live || token !== sequence.current) return;
        setChoices(result.data); setCursor(result.page.next_cursor); setError("");
      } catch (cause) { if (live && token === sequence.current) setError(conversationError(cause)); }
      finally { if (live && token === sequence.current) setLoading(false); }
    });
    return () => { live = false; mounted.current = false; };
  }, [choiceKind, question.id, reportId, turnId]);
  const selected = value?.kind === "multi_choice" ? value.choice_ids : value?.kind === "single_choice" ? [value.choice_id] : [];
  return <fieldset className="mt-4 space-y-3 rounded-xl border border-neutral-200 p-4" disabled={disabled}><legend className="px-2 font-semibold">{question.prompt}</legend><p className="text-sm text-neutral-600">{question.reason}</p>
    {choiceKind ? <><label className="block text-sm font-medium" htmlFor={`search-${question.id}`}>Search choices</label><div className="flex gap-2"><input id={`search-${question.id}`} maxLength={200} className={control} value={search} onChange={event => setSearch(event.target.value)} /><button type="button" className="min-h-11 rounded-xl border px-3" disabled={loading} onClick={() => void load(false, search)}>Search</button></div><p className="text-xs">Choose {question.minimum_selections}–{question.maximum_selections}. Selected {selected.length}. Choices are retained when searching or paging.</p><div className="max-h-72 space-y-2 overflow-y-auto">{choices.map(choice => <label key={choice.id} className="flex min-h-11 items-center gap-3 break-words rounded-lg border border-neutral-200 px-3 py-2"><input type={question.answer_kind === "single_choice" ? "radio" : "checkbox"} name={question.id} checked={selected.includes(choice.id)} onChange={event => { if (question.answer_kind === "single_choice") onChange({ kind: "single_choice", choice_id: choice.id }); else { const ids = event.target.checked ? [...selected, choice.id] : selected.filter(id => id !== choice.id); onChange({ kind: "multi_choice", choice_ids: ids }); } }} />{choice.label}</label>)}</div>{cursor && <button type="button" className="min-h-11 rounded-xl border px-3" disabled={loading} onClick={() => void load(true, search)}>More choices</button>}</> : question.answer_kind === "date_range" ? <div className="grid gap-3 sm:grid-cols-2">{(["start", "end"] as const).map(part => <label key={part} className="text-sm">{part === "start" ? "Start date" : "End date"}<input type="date" required className={control} value={value?.kind === "date_range" ? value[part] : ""} onChange={event => onChange({ kind: "date_range", start: value?.kind === "date_range" ? value.start : "", end: value?.kind === "date_range" ? value.end : "", [part]: event.target.value })} /></label>)}</div> : <label className="block text-sm">Your clarification<textarea required maxLength={4000} className={`${control} mt-2 min-h-28`} value={value?.kind === "text" ? value.text : ""} onChange={event => onChange({ kind: "text", text: event.target.value })} /></label>}
    {loading && <p role="status">Loading choices…</p>}{error && <p role="alert">{error}</p>}
  </fieldset>;
}
