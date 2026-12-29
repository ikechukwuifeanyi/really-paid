import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";

const DEV = process.env.NODE_ENV === "development";

/** Only scripts we put on the page may run, so text from a bank or a tool can never become one. */
function policy(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}' 'strict-dynamic'${DEV ? " 'unsafe-eval'" : ""}`,
    `style-src 'self'${DEV ? " 'unsafe-inline'" : ""}`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  const value = policy(randomBytes(16).toString("base64"));
  headers.set("content-security-policy", value); // Next.js reads the number for its own scripts here
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", value);
  return response;
}

/**
 * Pages only. Messages and files must not pass through here: Next.js copies a request's
 * body for the proxy, and cuts it at 10 MB without telling anyone.
 */
export const config = {
  matcher: [
    "/((?!_next/|in/|alerts.js$|live$|healthz|readyz|(?:connections|lists)/[^/]+/files$|orders/messages$).*)",
  ],
};
