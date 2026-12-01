import { LoginForm } from "./login-form";
import { safeReturnTo } from "@/lib/auth-api";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ returnTo?: string }> }) {
  const params = await searchParams;
  return <LoginForm returnTo={safeReturnTo(params.returnTo ?? "/")} />;
}
