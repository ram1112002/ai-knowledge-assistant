import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOrg } from "@/lib/auth/session";
import { AuthForm } from "@/components/auth-form";

export default async function LoginPage() {
  if (await getCurrentOrg()) redirect("/dashboard");

  return (
    <div className="card p-7">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <p className="mt-1.5 mb-6 text-sm muted">Access your organization&apos;s dashboard.</p>
      <AuthForm mode="login" />
      <p className="mt-5 text-sm muted">
        No account yet?{" "}
        <Link href="/register" className="font-medium text-brand-600 hover:underline">
          Create an organization
        </Link>
      </p>
      <div className="mt-6 rounded-lg border border-dashed p-3 text-xs muted">
        <p className="mb-1 font-medium">Seeded demo accounts</p>
        <p>northfield@example.edu / demo-password-1</p>
        <p>ops@harborline.example.com / demo-password-2</p>
        <p className="mt-1.5">Run <code className="font-mono">npm run setup</code> to create them.</p>
      </div>
    </div>
  );
}
