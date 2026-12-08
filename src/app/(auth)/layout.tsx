import Link from "next/link";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-12">
      <Link href="/" className="mb-8 text-sm muted hover:underline">
        ← AI Knowledge &amp; Decision Assistant
      </Link>
      {children}
    </main>
  );
}
