import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { heading, signIn } from "./helpers";

/**
 * The design-system catalog on a deployment that hides it (DESIGN_SYSTEM_PAGES=false: the same build served on
 * E2E_SHOWCASE_OFF_PORT, playwright.config.ts). Hidden like a page the user may not open: /ds answers the way /roles
 * answers a Viewer (status, headers and the shape of the answer, for a document load, an RSC request and a prefetch), signed
 * out it is a 404 rather than the sign-in redirect, and nothing names it. Not indistinguishable from a path that does
 * not exist: a denied page isn't either.
 */
const OFF = `http://localhost:${process.env.E2E_SHOWCASE_OFF_PORT}`;
test.use({ baseURL: OFF });

const CATALOG = ["/ds", "/ds/foundations", "/ds/components", "/ds/forms", "/ds/feedback", "/ds/data", "/ds/visuals", "/ds/motion"];
/** Strings only the catalog's pages hold (their headers and descriptions, features/ds/pages.ts). */
const CATALOG_TEXT = ["Form controls, calendars and time", "The component catalog and the way to every other page", "Brand, surfaces, color, the type scale"];
const MARKERS = ["x-middleware-rewrite", "x-nextjs-rewritten-path", "x-middleware-next"];
const KINDS = { document: {}, rsc: { rsc: "1" }, prefetch: { rsc: "1", "next-router-prefetch": "1" } } as const;

/** One answer with what differs per request or per path taken out: the date, the nonce, the path's own spelling. */
async function answer(request: APIRequestContext, path: string, kind: keyof typeof KINDS, hop: "first" | "final") {
  const url = kind === "document" ? path : `${path}?_rsc=w26`;
  const res = await request.get(url, { headers: KINDS[kind], maxRedirects: hop === "first" ? 0 : 5 });
  const clean = (v: string) => v.split(path).join("PATH").replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, "N");
  const headers = Object.entries(res.headers()).filter(([n]) => n !== "date").map(([n, v]) => `${n}: ${clean(v)}`).sort();
  const body = await res.text();
  return { status: res.status(), headers, body, shape: shape(body), raw: res.headers() };
}

/**
 * What a not-found answer is made of, apart from its route's own tree: each route's 404 still carries that route's
 * loading shape and entry chunk references (as /roles's carries the roles page's), so the bodies are not byte-equal.
 */
const shape = (b: string) => ({
  root: /<html[^>]*>/.exec(b)?.[0] ?? null,
  title: /<title>([^<]*)<\/title>/.exec(b)?.[1] ?? null,
  notFound: b.includes("NEXT_HTTP_ERROR_FALLBACK;404"),
  card: b.includes("Page not found"),
});

const designLinks = (page: Page) => page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Design system" });

test("signed out: every catalog page is a 404, not the sign-in redirect, with no catalog content and no rewrite marker", async ({ request }) => {
  for (const path of CATALOG) {
    for (const kind of Object.keys(KINDS) as (keyof typeof KINDS)[]) {
      const first = await answer(request, path, kind, "first");
      // A document load is the 404 itself; an RSC request first gets Next's cache-buster redirect (as /roles does).
      const final = kind === "document" ? first : await answer(request, path, kind, "final");
      expect(first.status, `${kind} ${path}`).toBe(kind === "document" ? 404 : 307);
      if (kind === "document") expect(final.body).toContain("Page not found");
      for (const m of MARKERS) expect(Object.keys(first.raw).concat(Object.keys(final.raw)), `${kind} ${path}`).not.toContain(m);
      for (const t of CATALOG_TEXT) expect(final.body, `${kind} ${path}`).not.toContain(t);
    }
  }
  // The same request to a page that exists for signed-in users only still goes to sign-in: only the catalog is gone.
  expect((await request.get("/roles", { maxRedirects: 0 })).status()).toBe(307);
});

test("signed in: a hidden catalog page answers like a page the role can't open, and nothing names it", async ({ page }) => {
  await signIn(page, "viewer@example.com");
  await expect(page).toHaveURL(`${OFF}/`);
  const request = page.request;
  for (const path of ["/ds", "/ds/forms"]) {
    for (const kind of Object.keys(KINDS) as (keyof typeof KINDS)[]) {
      for (const hop of ["first", "final"] as const) {
        const hidden = await answer(request, path, kind, hop);
        const denied = await answer(request, "/roles", kind, hop);
        const at = `${kind} ${hop} ${path}`;
        expect(hidden.status, at).toBe(denied.status);
        expect(hidden.headers, at).toEqual(denied.headers);
        expect(hidden.shape, at).toEqual(denied.shape);
        if (kind === "document") expect(hidden.shape.notFound, at).toBe(true);
        for (const m of MARKERS) expect(Object.keys(hidden.raw), at).not.toContain(m);
        for (const t of CATALOG_TEXT) expect(hidden.body, at).not.toContain(t);
      }
    }
  }

  // Navigation and page search offer no way in.
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Dashboard" })).toBeVisible();
  await expect(designLinks(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search pages" });
  await palette.getByRole("combobox").fill("Design");
  await expect(palette.getByText("No pages or actions match.")).toBeVisible();
  await page.keyboard.press("Escape");

  // A client navigation lands on the not-found card in the shell, as one to /roles does: no breadcrumb, no title.
  const land = async (to: string) => {
    await page.goto("/");
    await expect(designLinks(page)).toHaveCount(0);
    await page.evaluate((t) => (window as unknown as { next: { router: { push: (h: string) => void } } }).next.router.push(t), to);
    await expect(page).toHaveURL(`${OFF}${to}`);
    await heading(page, "Page not found");
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
    await expect(page).toHaveTitle(/^Page not found/);
    for (const t of CATALOG_TEXT) expect(await page.content()).not.toContain(t);
    return page.title();
  };
  const denied = await land("/roles");
  for (const to of ["/ds", "/ds/forms"]) expect(await land(to)).toBe(denied);
});
