import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentOrg } from "@/lib/auth/session";
import { llmStatus } from "@/lib/llm";
import { LogoutButton } from "@/components/logout-button";
import { DashboardNav } from "@/components/dashboard-nav";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const org = await getCurrentOrg();
  if (!org) redirect("/login");

  const status = llmStatus();

  return (
    <div className="min-h-screen">
      <header className="border-b bg-[var(--surface)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{org.name}</p>
            <p className="truncate text-xs muted">{org.email}</p>
          </div>
          <div className="flex items-center gap-3">
            <span
              className="hidden items-center gap-1.5 text-xs muted sm:inline-flex"
              title={status.provider}
            >
              <span className={`h-2 w-2 rounded-full ${status.live ? "bg-emerald-500" : "bg-amber-500"}`} />
              {status.live ? "LLM live" : "Offline provider"}
            </span>
            <LogoutButton />
          </div>
        </div>
        <div className="mx-auto max-w-6xl px-5">
          <DashboardNav />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8">{children}</main>

      <footer className="mx-auto max-w-6xl px-5 pb-10 text-xs muted">
        <Link href="/" className="hover:underline">Project overview</Link>
        {" · "}
        <a href="/api/health" className="hover:underline" target="_blank" rel="noreferrer">
          Health &amp; configuration
        </a>
      </footer>
    </div>
  );
}
