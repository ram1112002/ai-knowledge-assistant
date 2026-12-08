import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 and pdfjs-dist are native/Node-only; keep them external to the
  // server bundle so Next does not try to bundle their binaries.
  serverExternalPackages: ["better-sqlite3", "pdfjs-dist"],
  async headers() {
    return [
      {
        // The public assistant is designed to be embedded in third-party pages.
        // Framing is therefore allowed, but every other surface stays same-origin.
        source: "/a/:token",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
      },
      {
        source: "/dashboard/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
    ];
  },
};

export default nextConfig;
