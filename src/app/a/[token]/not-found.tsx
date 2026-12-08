export default function AssistantNotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <h1 className="mb-2 text-lg font-semibold">Assistant unavailable</h1>
        <p className="text-sm muted">
          This assistant link is not valid. It may have been regenerated — ask the site owner for
          an updated link.
        </p>
      </div>
    </main>
  );
}
