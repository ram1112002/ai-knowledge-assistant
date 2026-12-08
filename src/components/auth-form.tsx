"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);

    const form = new FormData(event.currentTarget);
    const payload =
      mode === "register"
        ? {
            name: String(form.get("name") ?? ""),
            email: String(form.get("email") ?? ""),
            password: String(form.get("password") ?? ""),
          }
        : {
            email: String(form.get("email") ?? ""),
            password: String(form.get("password") ?? ""),
          };

    try {
      const response = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();

      if (!response.ok) {
        const details = Array.isArray(data?.error?.details)
          ? ` ${data.error.details.map((d: { message: string }) => d.message).join(" ")}`
          : "";
        setError(`${data?.error?.message ?? "Something went wrong."}${details}`);
        setPending(false);
        return;
      }

      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Could not reach the server. Is it running?");
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {mode === "register" && (
        <div>
          <label className="label" htmlFor="name">Organization name</label>
          <input id="name" name="name" required minLength={2} className="input"
                 placeholder="Northfield University" autoComplete="organization" />
        </div>
      )}

      <div>
        <label className="label" htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required className="input"
               placeholder="admin@yourorg.com" autoComplete="email" />
      </div>

      <div>
        <label className="label" htmlFor="password">Password</label>
        <input id="password" name="password" type="password" required
               minLength={mode === "register" ? 8 : 1} className="input"
               placeholder={mode === "register" ? "At least 8 characters" : "••••••••"}
               autoComplete={mode === "register" ? "new-password" : "current-password"} />
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700
                                   dark:bg-red-950/50 dark:text-red-400">
          {error}
        </p>
      )}

      <button type="submit" disabled={pending} className="btn-primary w-full">
        {pending ? "Working…" : mode === "register" ? "Create organization" : "Sign in"}
      </button>
    </form>
  );
}
