"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, FileText, LockKeyhole } from "lucide-react";
import { getAuthSession, login, safeReturnTo } from "@/lib/auth-api";
import { ReportApiError } from "@/lib/api-client";

const inputClass = "mt-2 min-h-12 w-full rounded-xl border border-neutral-300 bg-white px-4 text-base text-neutral-950 outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20 disabled:opacity-60";
const buttonClass = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 font-semibold text-white hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-wait disabled:opacity-60";

export function LoginForm({ returnTo = "/" }: { returnTo?: string }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const busy = useRef(false), mounted = useRef(true), errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  async function submit(event?: FormEvent<HTMLFormElement>, checkOnly = false) {
    event?.preventDefault();
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    try {
      if (checkOnly) await getAuthSession(true); else await login(username, password);
      if (mounted.current) { router.replace(safeReturnTo(returnTo)); router.refresh(); }
    } catch (failure) {
      if (mounted.current) {
        setError(failure instanceof ReportApiError ? failure.message : "Sign-in could not be completed. Try again.");
        setUncertain(failure instanceof ReportApiError && (failure.status === 0 || failure.status >= 500));
      }
    } finally {
      busy.current = false;
      if (mounted.current) { setPassword(""); setPending(false); }
    }
  }

  return <main className="mx-auto flex min-h-screen w-full max-w-6xl items-center px-5 py-12 sm:px-8">
    <div className="grid w-full gap-10 md:grid-cols-2 md:items-center md:gap-16">
      <section className="max-w-lg">
        <Link href="/" className="inline-flex items-center gap-3 rounded-lg text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--accent)]"><span className="rounded-xl bg-emerald-100 p-3 text-[var(--accent)]"><FileText size={22} aria-hidden="true" /></span>Marketing Report Assistant</Link>
        <p className="mt-10 text-xs font-bold uppercase tracking-[0.2em] text-[var(--accent)]">Your reporting workspace</p>
        <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">Good data.<br />Clearer decisions.</h1>
        <p className="mt-5 max-w-md text-base leading-7 text-neutral-600">Turn your marketing data into a report you can review, refine and share. Sign in to pick up where you left off.</p>
        <div className="mt-8 flex items-center gap-2 text-sm text-neutral-600"><LockKeyhole size={17} aria-hidden="true" /> Your reports stay in your workspace.</div>
      </section>
      <section aria-labelledby="login-heading" className="rounded-3xl border border-neutral-200 bg-white p-7 shadow-sm sm:p-10">
        <h2 id="login-heading" className="text-2xl font-semibold tracking-tight">Welcome back</h2>
        <p className="mt-2 text-sm leading-6 text-neutral-600">Sign in with your local account. No registration needed.</p>
        <form onSubmit={event => void submit(event)} className="mt-8 space-y-5">
          <div><label htmlFor="username" className="text-sm font-semibold">Username</label><input id="username" name="username" autoComplete="username" required maxLength={100} value={username} onChange={event => setUsername(event.target.value)} disabled={pending} className={inputClass} /></div>
          <div><label htmlFor="password" className="text-sm font-semibold">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required maxLength={128} value={password} onChange={event => setPassword(event.target.value)} disabled={pending} className={inputClass} /></div>
          {error && <div ref={errorRef} role="alert" tabIndex={-1} className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">{error}</div>}
          <button type="submit" disabled={pending} className={`${buttonClass} w-full`}>{pending ? "Signing in…" : "Sign in"}<ArrowRight size={18} aria-hidden="true" /></button>
          {uncertain && <button type="button" disabled={pending} onClick={() => void submit(undefined, true)} className="min-h-11 w-full rounded-xl border border-neutral-300 px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[var(--accent)]">Check session</button>}
          <p role="status" aria-live="polite" className="sr-only">{pending ? "Checking your session" : ""}</p>
        </form>
        <p className="mt-6 border-t border-neutral-100 pt-5 text-xs leading-5 text-neutral-500">Use the username and password configured for this local installation.</p>
      </section>
    </div>
  </main>;
}
