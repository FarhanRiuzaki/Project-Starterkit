import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { heading, signIn } from "./helpers";

/**
 * The design-system catalog on a deployment that hides it: the E2E build (NEXT_DIST_DIR, .next-e2e) served by a second
 * `next start` this spec owns, on E2E_SHOWCASE_OFF_PORT (else E2E_PORT + 1), with DESIGN_SYSTEM_PAGES empty (unset), the
 * production default; against the same API (E2E_INTERNAL_API_TOKEN, playwright.config.ts). Started here rather than
 * in the config so only the shard that runs this spec pays for it. Hidden like a page the user may not open: /ds
 * answers the way /roles answers a Viewer (status, headers and the shape of the answer, for a document load, an RSC
 * request and a prefetch), signed out it is a 404 rather than the sign-in redirect, and no answer names the catalog's
 * screens. Not indistinguishable from a path that does not exist: a denied page isn't either.
 */
const PORT = Number(process.env.E2E_SHOWCASE_OFF_PORT ?? Number(process.env.E2E_PORT ?? 3123) + 1);
const OFF = `http://localhost:${PORT}`;
test.use({ baseURL: OFF });

let server: ChildProcess | undefined;
test.beforeAll(async () => {
  const web = path.resolve(import.meta.dirname, "../..");
  const env: NodeJS.ProcessEnv = {
    ...process.env, NODE_ENV: "production", NEXT_DIST_DIR: process.env.NEXT_DIST_DIR?.trim() || ".next-e2e",
    SESSION_SECRET: randomBytes(32).toString("base64url"), INTERNAL_API_TOKEN: process.env.E2E_INTERNAL_API_TOKEN,
    API_BASE_URL: `http://127.0.0.1:${process.env.E2E_API_PORT ?? 4123}`, APP_URL: OFF,
  };
  // Set, not deleted: Next loads apps/web/.env.local and lets it fill any key the process environment lacks, so a
  // developer's DESIGN_SYSTEM_PAGES=true there would turn the catalog on here. An empty value wins over the file and
  // config.ts reads it as unset, so this still runs the production default.
  env.DESIGN_SYSTEM_PAGES = "";
  delete env.OAUTH_MOCK;
  const started = Date.now();
  server = spawn(path.join(web, "node_modules/.bin/next"), ["start", "-p", String(PORT)], { cwd: web, env, stdio: "ignore", detached: true });
  for (;;) {
    if (server.exitCode !== null) throw new Error(`The showcase-off web server exited (${server.exitCode}); is port ${PORT} free?`);
    if (await fetch(`${OFF}/login`).then((r) => r.ok, () => false)) break;
    if (Date.now() - started > 60_000) throw new Error(`The showcase-off web server did not answer on ${OFF} within 60 s.`);
    await new Promise((r) => setTimeout(r, 100));
  }
  console.log(`showcase-off server ready on ${OFF} in ${Date.now() - started} ms`);
});
test.afterAll(() => {
  if (server?.pid) process.kill(-server.pid, "SIGTERM"); // the whole group: `next start` runs the server in a child
});

const CATALOG = ["/ds", "/ds/foundations", "/ds/components", "/ds/forms", "/ds/feedback", "/ds/data", "/ds/visuals", "/ds/motion"];
/** Strings only the catalog's pages hold (their headers and descriptions, features/ds/pages.ts). */
const CATALOG_TEXT = ["Form controls, calendars and time", "The component catalog and the way to every other page", "Brand, surfaces, color, the type scale"];
/** The catalog pages' screen exports (the client references a rendered page would name) and the section's name. */
const CATALOG_NAMES = ["DsOverview", "DsFoundations", "DsComponents", "DsForms", "DsFeedback", "DsData", "DsVisuals", "DsMotion", "Design system"];
const MARKERS = ["x-middleware-rewrite", "x-nextjs-rewritten-path", "x-middleware-next"];
/** Nothing in an answer names a catalog screen or the section, nor shows its copy. */
const namesNothing = (body: string, at: string) => {
  for (const t of [...CATALOG_NAMES, ...CATALOG_TEXT]) expect(body, `${at} names ${t}`).not.toContain(t);
};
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
      namesNothing(first.body, `${kind} first ${path}`);
      namesNothing(final.body, `${kind} final ${path}`);
    }
  }
  // The same request to a page that exists for signed-in users only still goes to sign-in: only the catalog is gone.
  expect((await request.get("/roles", { maxRedirects: 0 })).status()).toBe(307);
});

test("signed in: a hidden catalog page answers like a page the role can't open, and nothing names it", async ({ page }) => {
  await signIn(page, "viewer@example.com");
  await expect(page).toHaveURL(`${OFF}/`);
  const request = page.request;
  for (const path of CATALOG) {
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
        namesNothing(hidden.body, at);
        // The control: the denied page's answer doesn't name its screen either.
        expect(denied.body, at).not.toContain("RolesPage");
      }
    }
  }

  // Navigation and page search offer no way in.
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Menu" }).getByRole("link", { name: "Dashboard" })).toBeVisible();
  await expect(designLinks(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Go to a page or task" });
  await palette.getByRole("combobox").fill("Design");
  await expect(palette.getByText("No pages or actions match.")).toBeVisible();
  await page.keyboard.press("Escape");

  // A client navigation lands on the not-found card in the shell, as one to /roles does: no breadcrumb, no title.
  const land = async (to: string) => {
    await page.goto("/");
    await expect(designLinks(page)).toHaveCount(0);
    const flight: Promise<string>[] = [];
    const onResponse = (r: { url: () => string; text: () => Promise<string> }) => { if (new URL(r.url()).pathname === to) flight.push(r.text().catch(() => "")); };
    page.on("response", onResponse);
    await page.evaluate((t) => (window as unknown as { next: { router: { push: (h: string) => void } } }).next.router.push(t), to);
    await expect(page).toHaveURL(`${OFF}${to}`);
    await heading(page, "Page not found");
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveCount(0);
    await expect(page).toHaveTitle(/^Page not found/);
    page.off("response", onResponse);
    expect(flight.length, `${to}: the navigation's RSC answer`).toBeGreaterThan(0);
    for (const body of await Promise.all(flight)) if (to !== "/roles") namesNothing(body, `client navigation ${to}`);
    if (to !== "/roles") namesNothing(await page.content(), `page after ${to}`);
    return page.title();
  };
  const denied = await land("/roles");
  for (const to of CATALOG) expect(await land(to)).toBe(denied);
});
