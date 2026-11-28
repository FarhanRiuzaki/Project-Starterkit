import { type NextRequest, NextResponse } from "next/server";
import { config as appConfig } from "./lib/server/config";
import { isShowcasePath } from "./lib/shared/nav";
import { securityHeaders } from "./security-headers";

/**
 * CSP with a per-request nonce plus the security headers, on every matched request (Next 16: proxy = middleware;
 * Node runtime). No permission checks here: layouts (requirePagePermission) and the API (behind app/api) do that.
 * The one exception is the design-system catalog: while the deployment hides it (config DESIGN_SYSTEM_PAGES), every
 * request under /ds, a document load or a client navigation, is rewritten to a path no route has, so it gets the
 * unknown page's 404.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  // React's development stack reconstruction needs eval; production keeps the nonce-only script policy.
  const sec = securityHeaders({ nonce, secure: process.env.COOKIE_SECURE === "true", development: process.env.NODE_ENV === "development" });
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", sec["Content-Security-Policy"]!);
  // Requested page for the sign-in deep link (?next=); page-guard validates it with signInHref. nextUrl is a WHATWG
  // URL, so dot segments (also %2e%2e) are already resolved. Drop the client router's _rsc cache-buster.
  const search = new URLSearchParams(request.nextUrl.search);
  search.delete("_rsc");
  const qs = search.toString();
  headers.set("x-pathname", request.nextUrl.pathname + (qs ? `?${qs}` : ""));
  const res = hidden(request.nextUrl.pathname)
    ? NextResponse.rewrite(new URL(HIDDEN, request.url), { request: { headers } })
    : NextResponse.next({ request: { headers } });
  for (const [k, v] of Object.entries(sec)) res.headers.set(k, v);
  return res;
}

/** A private folder name (`_`), so no route can ever answer it: the root not-found page, 404. */
const HIDDEN = "/_hidden";

/**
 * The catalog's path while the deployment hides it. Read as the router may: percent-escapes decoded (`/%64s`), repeated
 * slashes as one (`//ds`).
 */
function hidden(pathname: string): boolean {
  let p = pathname;
  try { p = decodeURIComponent(pathname); } catch { /* a malformed escape: matched as sent */ }
  return isShowcasePath(p.replace(/\/{2,}/g, "/")) && !appConfig().DESIGN_SYSTEM_PAGES;
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico).*)" }],
};
