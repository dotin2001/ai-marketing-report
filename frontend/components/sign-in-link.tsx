"use client";
import Link from "next/link";
import { loginHref } from "@/lib/auth-api";

export function SignInLink({ returnTo = "/", navigate }: { returnTo?: string; navigate?: (href: string) => void }) {
  const href = loginHref(returnTo);
  return <Link href={href} onClick={navigate ? event => { event.preventDefault(); navigate(href); } : undefined} className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-neutral-300 bg-white px-4 text-sm font-semibold text-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]">Sign in</Link>;
}
