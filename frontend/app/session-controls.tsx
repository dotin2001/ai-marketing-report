"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuthSession, logout, clearAuthSession, type AuthSession } from "@/lib/auth-api";
import { ReportApiError } from "@/lib/api-client";

export function SessionControls({ onSignedOut }: { onSignedOut: () => void }) {
  const router = useRouter();
  const [session, setSession] = useState<AuthSession | null>(null), [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const mounted = useRef(true), busy = useRef(false);
  async function read() {
    try { const current = await getAuthSession(); if (mounted.current) { setSession(current); setError(""); } }
    catch { if (mounted.current) setError("Session controls are unavailable. Refresh your session."); }
  }
  useEffect(() => { mounted.current = true; void Promise.resolve().then(() => { if (mounted.current) void read(); }); return () => { mounted.current = false; }; }, []);
  function finish() { clearAuthSession(); onSignedOut(); router.replace("/login"); router.refresh(); }
  async function signOut() {
    if (busy.current) return;
    busy.current = true; setPending(true); setError("");
    try { await logout(); if (mounted.current) finish(); }
    catch (failure) {
      if (failure instanceof ReportApiError && failure.status === 401) { if (mounted.current) finish(); }
      else {
        try { await getAuthSession(true); if (mounted.current) setError("You are still signed in. Try signing out again."); }
        catch (check) {
          if (check instanceof ReportApiError && check.status === 401) { if (mounted.current) finish(); }
          else if (mounted.current) setError("Sign-out could not be confirmed. Check your connection and try again.");
        }
      }
    } finally { busy.current = false; if (mounted.current) setPending(false); }
  }
  return <div className="flex flex-wrap items-center gap-3 text-sm text-neutral-600">
    {session && <><span>Signed in as <strong className="text-neutral-950">{session.username}</strong></span><button type="button" disabled={pending} onClick={() => void signOut()} className="min-h-11 rounded-xl border border-neutral-300 bg-white px-4 font-semibold focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-60">{pending ? "Signing out…" : "Sign out"}</button></>}
    {error && <><p role="status">{error}</p><button type="button" disabled={pending} onClick={() => void read()} className="min-h-11 underline focus-visible:outline-2 focus-visible:outline-[var(--accent)]">Refresh session</button></>}
  </div>;
}
