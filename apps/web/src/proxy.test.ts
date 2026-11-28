import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { proxy } from "./proxy";

/** The deployment's catalog switch (config DESIGN_SYSTEM_PAGES), as each test sets it. */
const showcase = vi.hoisted(() => ({ on: true }));
vi.mock("./lib/server/config", () => ({ config: () => ({ DESIGN_SYSTEM_PAGES: showcase.on }) }));

const call = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`http://c:3000${path}`, { headers }));
const forwarded = (r: Response, name: string) => r.headers.get(`x-middleware-request-${name}`);

describe("proxy", () => {
  it("every request passes through with the nonce CSP and the security headers", () => {
    for (const p of ["/", "/users", "/login", "/api/users"]) {
      const r = call(p);
      expect(r.headers.get("x-middleware-next"), p).toBe("1");
      expect(r.headers.get("x-middleware-rewrite"), p).toBeNull();
      const csp = r.headers.get("Content-Security-Policy")!;
      const nonce = forwarded(r, "x-nonce")!;
      expect(csp, p).toContain(`'nonce-${nonce}'`);
      expect(forwarded(r, "content-security-policy"), p).toBe(csp);
      expect(r.headers.get("X-Frame-Options")).toBe("DENY");
      expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(r.headers.get("Strict-Transport-Security")).toBeNull();
    }
  });

  it("a fresh nonce per request", () => {
    expect(forwarded(call("/"), "x-nonce")).not.toBe(forwarded(call("/"), "x-nonce"));
  });

  it("x-pathname (the sign-in deep link) drops the client router's _rsc parameter", () => {
    expect(forwarded(call("/users?page=2&_rsc=abc"), "x-pathname")).toBe("/users?page=2");
    expect(forwarded(call("/users?_rsc=1"), "x-pathname")).toBe("/users");
  });

  it("raw path tricks reach x-pathname as the page they name", () => {
    for (const [raw, want] of [["/me/../users", "/users"], ["/me/%2e%2e/users", "/users"], ["/me/%2E%2E/roles", "/roles"], ["/api/../audit", "/audit"]]) {
      expect(forwarded(call(raw!), "x-pathname"), raw).toBe(want);
    }
  });

  it("a client-sent x-pathname or x-nonce is overwritten", () => {
    const r = call("/users", { "x-pathname": "//evil.com", "x-nonce": "mine" });
    expect(forwarded(r, "x-pathname")).toBe("/users");
    expect(forwarded(r, "x-nonce")).not.toBe("mine");
  });

  describe("the design-system catalog (DESIGN_SYSTEM_PAGES)", () => {
    const CATALOG = ["/ds", "/ds/", "/ds/foundations", "/ds/components", "/ds/forms", "/ds/feedback", "/ds/data", "/ds/visuals", "/ds/motion", "/ds/forms?_rsc=x"];
    const SPELLINGS = ["/%64s", "/%64%73/forms", "/ds%2Fforms", "//ds", "//ds//forms", "/me/../ds", "/me/%2e%2e/ds/data", "/x/%2E%2E/ds"];

    it("off: /ds and every page below it, however spelled, are rewritten to a path no route has, with the security headers", () => {
      showcase.on = false;
      for (const p of [...CATALOG, ...SPELLINGS]) {
        const r = call(p, { rsc: "1" });
        expect(r.headers.get("x-middleware-rewrite"), p).toBe("http://c:3000/_hidden");
        expect(r.headers.get("x-middleware-next"), p).toBeNull();
        expect(r.headers.get("Content-Security-Policy"), p).toContain("'nonce-");
        expect(r.headers.get("X-Frame-Options"), p).toBe("DENY");
      }
    });

    it("off: every other page passes as before, a look-alike path included", () => {
      showcase.on = false;
      for (const p of ["/", "/users", "/dsx", "/ds-pages", "/d/s", "/me", "/login", "/api/ds"]) {
        const r = call(p);
        expect(r.headers.get("x-middleware-next"), p).toBe("1");
        expect(r.headers.get("x-middleware-rewrite"), p).toBeNull();
      }
    });

    it("on: the catalog passes through like any page", () => {
      showcase.on = true;
      for (const p of CATALOG) {
        const r = call(p);
        expect(r.headers.get("x-middleware-next"), p).toBe("1");
        expect(r.headers.get("x-middleware-rewrite"), p).toBeNull();
      }
    });
  });
});
