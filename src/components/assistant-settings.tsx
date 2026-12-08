"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CopyButton } from "@/components/copy-button";

export function AssistantSettings({
  token: initialToken,
  baseUrl,
  allowedOrigins: initialOrigins,
}: {
  token: string;
  baseUrl: string;
  allowedOrigins: string[];
}) {
  const router = useRouter();
  const [token, setToken] = useState(initialToken);
  const [origins, setOrigins] = useState(initialOrigins.join(", "));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const assistantUrl = `${baseUrl}/a/${token}`;

  const iframeSnippet = `<!-- ${baseUrl.replace(/^https?:\/\//, "")} assistant -->
<iframe
  src="${assistantUrl}"
  title="Knowledge assistant"
  style="width:100%;max-width:440px;height:620px;border:1px solid #e3e7ee;border-radius:12px"
  loading="lazy"
></iframe>`;

  const scriptSnippet = `<!-- Floating launcher: drops a chat bubble in the corner -->
<div id="akda-root"></div>
<script>
(function () {
  var url = "${assistantUrl}";
  var root = document.getElementById("akda-root");

  var panel = document.createElement("iframe");
  panel.src = url;
  panel.title = "Knowledge assistant";
  panel.style.cssText =
    "position:fixed;bottom:88px;right:20px;width:380px;height:560px;max-width:calc(100vw - 40px);" +
    "max-height:calc(100vh - 120px);border:1px solid #e3e7ee;border-radius:14px;background:#fff;" +
    "box-shadow:0 12px 40px rgba(0,0,0,.18);display:none;z-index:2147483000";

  var button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", "Open the knowledge assistant");
  button.textContent = "Ask a question";
  button.style.cssText =
    "position:fixed;bottom:20px;right:20px;padding:12px 20px;border:0;border-radius:999px;" +
    "background:#2a51e4;color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer;" +
    "box-shadow:0 6px 20px rgba(42,81,228,.4);z-index:2147483001";

  button.addEventListener("click", function () {
    var open = panel.style.display === "block";
    panel.style.display = open ? "none" : "block";
    button.textContent = open ? "Ask a question" : "Close";
  });

  root.appendChild(panel);
  root.appendChild(button);
})();
</script>`;

  async function regenerate() {
    if (
      !window.confirm(
        "Regenerate the assistant token?\n\nEvery embed using the current token stops working " +
          "immediately and you will need to paste the new snippet wherever it is installed.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);

    const response = await fetch("/api/assistant/regenerate", { method: "POST" });
    const data = await response.json();
    setBusy(false);

    if (!response.ok) {
      setError(data?.error?.message ?? "Could not regenerate the token.");
      return;
    }
    setToken(data.assistantToken);
    setNotice("Token regenerated. Update your embed code wherever it is installed.");
    router.refresh();
  }

  async function saveOrigins() {
    setBusy(true);
    setError(null);
    setNotice(null);

    const response = await fetch("/api/assistant/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        allowedOrigins: origins.split(",").map((s) => s.trim()).filter(Boolean),
      }),
    });
    const data = await response.json();
    setBusy(false);

    if (!response.ok) {
      setError(data?.error?.message ?? "Could not save the allowlist.");
      return;
    }
    setNotice(
      data.organization.allowedOrigins.length === 0
        ? "Allowlist cleared — the assistant may be embedded on any domain."
        : `Allowlist saved: ${data.organization.allowedOrigins.join(", ")}`,
    );
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {error && (
        <p role="alert" className="card border-red-300 bg-red-50 p-3.5 text-sm text-red-700
                                   dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {error}
        </p>
      )}
      {notice && (
        <p className="card border-emerald-300 bg-emerald-50 p-3.5 text-sm text-emerald-800
                      dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {notice}
        </p>
      )}

      <section className="card p-6">
        <h2 className="mb-1 font-semibold">Assistant URL</h2>
        <p className="mb-4 text-sm muted">
          Public and login-free. The token identifies the assistant and nothing else — it cannot
          reach this dashboard or any administrative API.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg border bg-ink-50 px-3 py-2
                           font-mono text-xs dark:bg-ink-900">
            {assistantUrl}
          </code>
          <CopyButton value={assistantUrl} label="Copy URL" />
          <a href={`/a/${token}`} target="_blank" rel="noreferrer"
             className="btn-secondary !px-3 !py-1.5 text-xs">
            Open
          </a>
          <button type="button" className="btn-danger !px-3 !py-1.5 text-xs"
                  disabled={busy} onClick={() => void regenerate()}>
            Regenerate
          </button>
        </div>
      </section>

      <section className="card p-6">
        <h2 className="mb-1 font-semibold">Embed code</h2>
        <p className="mb-4 text-sm muted">
          Paste either snippet into any HTML page.{" "}
          <a href="/embed-demo.html" target="_blank" rel="noreferrer"
             className="text-brand-600 hover:underline">
            See a working demo page
          </a>
          .
        </p>

        <div className="space-y-5">
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">Inline iframe</p>
              <CopyButton value={iframeSnippet} label="Copy" />
            </div>
            <pre className="code"><code>{iframeSnippet}</code></pre>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-medium">Floating launcher (JavaScript)</p>
              <CopyButton value={scriptSnippet} label="Copy" />
            </div>
            <pre className="code max-h-72"><code>{scriptSnippet}</code></pre>
          </div>
        </div>
      </section>

      <section className="card p-6">
        <h2 className="mb-1 font-semibold">Embed allowlist</h2>
        <p className="mb-4 text-sm muted">
          Optional. Restrict which domains may call this assistant. Leave empty to allow any
          domain. Subdomains of a listed host are allowed.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[260px] flex-1">
            <label className="label" htmlFor="origins">Allowed hosts (comma-separated)</label>
            <input id="origins" className="input" value={origins}
                   onChange={(e) => setOrigins(e.target.value)}
                   placeholder="example.com, docs.example.com" />
          </div>
          <button type="button" className="btn-primary" disabled={busy}
                  onClick={() => void saveOrigins()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </section>
    </div>
  );
}
