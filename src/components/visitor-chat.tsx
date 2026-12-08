"use client";

/**
 * Visitor-facing chat. This is what renders inside the iframe on a customer's
 * website, so it is self-contained, keyboard accessible, and sized to work from
 * 320px upward.
 *
 * It calls POST /api/ask with the public assistant token and never requests the
 * decision trace — a visitor sees the answer and its sources, nothing internal.
 */

import { useEffect, useRef, useState } from "react";
import { AnswerBody } from "@/components/answer-body";

interface Reference {
  filename: string;
  page: string;
  heading: string;
  snippet: string;
  label: string;
}

interface Message {
  id: string;
  role: "visitor" | "assistant";
  content: string;
  references?: Reference[];
  outcome?: string;
  followUp?: string;
  isError?: boolean;
}

export function VisitorChat({
  token,
  orgName,
  greeting,
  hasDocuments,
}: {
  token: string;
  orgName: string;
  greeting: string;
  hasDocuments: boolean;
}) {
  const [messages, setMessages] = useState<Message[]>([
    { id: "greeting", role: "assistant", content: greeting },
  ]);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, pending]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || pending) return;

    const visitorMessage: Message = {
      id: `v-${Date.now()}`,
      role: "visitor",
      content: question,
    };

    // Conversation context, excluding the synthetic greeting.
    const history = messages
      .filter((m) => m.id !== "greeting" && !m.isError)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, visitorMessage]);
    setInput("");
    setPending(true);

    try {
      const response = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, question, history }),
      });
      const data = await response.json();

      if (!response.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: "assistant",
            content: data?.error?.message ?? "Something went wrong. Please try again.",
            isError: true,
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            content: data.answer,
            references: data.references ?? [],
            outcome: data.outcome,
            followUp: data.followUp,
          },
        ]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: "I could not reach the assistant service. Please try again in a moment.",
          isError: true,
        },
      ]);
    } finally {
      setPending(false);
      inputRef.current?.focus();
    }
  }

  return (
    <div className="flex h-screen min-h-[420px] flex-col bg-[var(--bg)]">
      <header className="shrink-0 border-b bg-[var(--surface)] px-4 py-3">
        <p className="truncate text-sm font-semibold">{orgName}</p>
        <p className="text-xs muted">
          {hasDocuments
            ? "Answers come from this organization's own documents"
            : "No documents have been uploaded yet"}
        </p>
      </header>

      <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4"
           role="log" aria-live="polite" aria-label="Conversation">
        {messages.map((message) =>
          message.role === "visitor" ? (
            <div key={message.id} className="flex justify-end">
              <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-brand-600 px-3.5 py-2
                            text-sm text-white">
                {message.content}
              </p>
            </div>
          ) : (
            <div key={message.id} className="flex justify-start">
              <div
                className={`max-w-[92%] rounded-2xl rounded-bl-sm border px-3.5 py-2.5 ${
                  message.isError
                    ? "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                    : "bg-[var(--surface)]"
                }`}
              >
                <AnswerBody text={message.content} />

                {message.followUp && (
                  <p className="mt-2 text-sm muted">{message.followUp}</p>
                )}

                {message.references && message.references.length > 0 && (
                  <div className="mt-3 border-t pt-2.5">
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide muted">
                      Sources
                    </p>
                    <ul className="space-y-1.5">
                      {message.references.map((ref, i) => (
                        <li key={i}>
                          <details className="group">
                            <summary className="cursor-pointer text-xs font-medium
                                                text-brand-700 hover:underline dark:text-brand-400">
                              {ref.label}
                              {ref.heading ? ` · ${ref.heading}` : ""}
                            </summary>
                            <p className="mt-1 text-xs muted">{ref.snippet}</p>
                          </details>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          ),
        )}

        {pending && (
          <div className="flex justify-start">
            <p className="rounded-2xl rounded-bl-sm border bg-[var(--surface)] px-3.5 py-2.5
                          text-sm muted">
              <span className="inline-flex gap-1" aria-label="Thinking">
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:0ms]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:150ms]" />
                <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-current [animation-delay:300ms]" />
              </span>
            </p>
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => { e.preventDefault(); void send(input); }}
        className="shrink-0 border-t bg-[var(--surface)] p-3"
      >
        <div className="flex gap-2">
          <label className="sr-only" htmlFor="visitor-question">Your question</label>
          <input
            id="visitor-question"
            ref={inputRef}
            className="input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a question…"
            maxLength={1000}
            disabled={pending}
            autoComplete="off"
          />
          <button type="submit" className="btn-primary shrink-0" disabled={pending || !input.trim()}>
            Send
          </button>
        </div>
        <p className="mt-2 text-center text-[11px] muted">
          Answers are grounded in {orgName}&apos;s uploaded documents.
        </p>
      </form>
    </div>
  );
}
