import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // The development server may not write files into the project.
  agentRules: false,
  devIndicators: false, // it would lie over the menu of a phone
  logging: { serverFunctions: false }, // the development log would print what people type
  // The container's disk can't be written to, and nothing here is made ahead of time.
  experimental: { agentUpgrade: false, isrFlushToDisk: false },
  serverExternalPackages: ["pg", "pg-boss", "better-auth", "imapflow", "mailauth"],
  // Browsers can ask for this before they have read which icon the page names.
  rewrites: async () => [{ source: "/favicon.ico", destination: "/icon.svg" }],
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        {
          key: "Content-Security-Policy",
          value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        },
        // "no-referrer" would also hide where our own forms come from, and they would be refused.
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    },
  ],
};

export default config;
