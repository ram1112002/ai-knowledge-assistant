"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/knowledge", label: "Knowledge base" },
  { href: "/dashboard/rules", label: "Decision rules" },
  { href: "/dashboard/assistant", label: "Assistant & embed" },
  { href: "/dashboard/usage", label: "Usage" },
];

export function DashboardNav() {
  const pathname = usePathname();

  return (
    <nav className="-mb-px flex gap-1 overflow-x-auto" aria-label="Dashboard sections">
      {LINKS.map((link) => {
        const active =
          link.href === "/dashboard" ? pathname === link.href : pathname.startsWith(link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition-colors ${
              active
                ? "border-brand-600 font-medium text-brand-700 dark:text-brand-400"
                : "border-transparent muted hover:text-[var(--text)]"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
