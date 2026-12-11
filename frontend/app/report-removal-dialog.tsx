"use client";

import { useEffect, useRef } from "react";
import { SignInLink } from "@/components/sign-in-link";
import { ReportApiError, type ReportSummary } from "@/lib/reports-api";

export interface RemovalIntent {
  report: ReportSummary;
  key: string;
  pending: boolean;
  error: ReportApiError | null;
}

export function ReportRemovalDialog({ intent, onCancel, onConfirm }: {
  intent: RemovalIntent;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    cancel.current?.focus();
    return () => dialog?.close();
  }, []);

  const uncertain = intent.error && (intent.error.status === 0 || intent.error.status >= 500);
  const sessionError = intent.error?.status === 401 || intent.error?.status === 403;
  return (
    <dialog ref={modal} aria-labelledby="remove-report-title" aria-describedby="remove-report-description" aria-busy={intent.pending}
      onCancel={(event) => { event.preventDefault(); if (!intent.pending) onCancel(); }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]"));
        const first = controls[0], last = controls.at(-1);
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-6 text-neutral-950 shadow-xl backdrop:bg-neutral-950/50 sm:p-8">
      <h2 id="remove-report-title" className="break-words text-xl font-semibold">Remove report “{intent.report.name}”?</h2>
      <p id="remove-report-description" className="mt-4 text-sm leading-6 text-neutral-600">This report will disappear from your workspace and become inaccessible. Original sources, stored data, saved history and PDFs are retained. This release has no restore action.</p>
      {intent.pending && <p role="status" className="mt-4 text-sm">Removing report…</p>}
      {intent.error && <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
        <p>{uncertain ? "Removal outcome is uncertain. The report may already be removed. Retry to confirm using the same request." : intent.error.status === 404 ? "The report is unavailable. Removal has not been confirmed." : intent.error.message}</p>
        {sessionError && <div className="mt-3"><SignInLink /></div>}
      </div>}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <button ref={cancel} type="button" disabled={intent.pending} onClick={onCancel} className="min-h-11 rounded-xl border border-neutral-300 px-5 py-2 text-sm font-semibold hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50">Cancel</button>
        <button type="button" disabled={intent.pending} onClick={onConfirm} className="min-h-11 rounded-xl bg-red-800 px-5 py-2 text-sm font-semibold text-white hover:bg-red-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-800 disabled:opacity-50">{intent.pending ? "Removing…" : intent.error ? "Retry removal" : "Remove report"}</button>
      </div>
    </dialog>
  );
}
