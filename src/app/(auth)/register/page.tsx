import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOrg } from "@/lib/auth/session";
import { AuthForm } from "@/components/auth-form";

export default async function RegisterPage() {
  if (await getCurrentOrg()) redirect("/dashboard");

  return (
    <div className="card p-7">
      <h1 className="text-2xl font-semibold">Create your organization</h1>
      <p className="mt-1.5 mb-6 text-sm muted">
        You get an isolated knowledge base and your own assistant URL.
      </p>
      <AuthForm mode="register" />
      <p className="mt-5 text-sm muted">
        Already registered?{" "}
        <Link href="/login" className="font-medium text-brand-600 hover:underline">Sign in</Link>
      </p>
    </div>
  );
}
