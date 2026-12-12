import { describe, expect, it } from "vitest";
import { importsIn, importsOf, read, repoRel, scan, strip, WEB_SRC } from "./scan";

/**
 * The page anatomy (ui-standard §1), checked through the shared components every page type uses: a route's
 * page.tsx delegates to a feature screen, so each check follows the static import graph from page.tsx into its
 * feature folder (the screen and the files of that folder it imports, transitively), not page.tsx alone.
 */
type F = { r: string; src: string; imp: string[] };
const WEB = "apps/web/src/";
const MAIN = `${WEB}app/(main)/`;
const files: F[] = scan([WEB_SRC], /\.(ts|tsx)$/).map((f) => ({ r: repoRel(f), src: read(f), imp: importsOf(f) }));
const f = (r: string, src: string): F => ({ r, src, imp: importsIn(src) });

const featureOf = (r: string) => (r.startsWith(`${WEB}features/`) ? r.split("/")[4] ?? null : null);
/** "@/features/x/y" or "./y" from `from` → the file it names (.tsx, .ts), or null. */
function resolve(byPath: Map<string, F>, from: string, spec: string): F | null {
  let base: string;
  if (spec.startsWith("@/")) base = WEB + spec.slice(2);
  else if (spec.startsWith(".")) {
    const parts = from.split("/").slice(0, -1);
    for (const p of spec.split("/")) { if (p === "..") parts.pop(); else if (p !== ".") parts.push(p); }
    base = parts.join("/");
  } else return null;
  return byPath.get(`${base}.tsx`) ?? byPath.get(`${base}.ts`) ?? byPath.get(base) ?? null;
}
/** The route of a page.tsx under (main): "/users/[id]/edit". */
const routeOf = (r: string) => r.slice(MAIN.length - 1, -"/page.tsx".length) || "/";
const pages = (fs: F[]) => fs.filter(({ r }) => r.startsWith(MAIN) && r.endsWith("/page.tsx"));

/** The feature files a page reaches: the screens page.tsx imports and, transitively, the files of their feature folder. */
function screenFiles(fs: F[], page: F): F[] {
  const byPath = new Map(fs.map((x) => [x.r, x]));
  const seen = new Map<string, F>();
  const queue = page.imp.filter((s) => s.startsWith("@/features/")).map((s) => resolve(byPath, page.r, s)).filter((x): x is F => !!x);
  while (queue.length) {
    const x = queue.shift()!;
    if (seen.has(x.r)) continue;
    seen.set(x.r, x);
    for (const s of x.imp) {
      const t = resolve(byPath, x.r, s);
      if (t && featureOf(t.r) === featureOf(x.r)) queue.push(t);
    }
  }
  return [...seen.values()];
}
const renders = (xs: F[], tag: string) => xs.some(({ src }) => new RegExp(`<${tag}\\b`).test(strip(src)));

/** Pages that render no screen of their own, with the reason. */
const NO_SCREEN: Record<string, string> = {
  "/mappings": "an entry: redirects to an authorized space mapping library, or answers 404",
  "/reports": "an entry: redirects to an authorized space report library, or answers 404",
  "/spaces": "an entry: redirects to a space's members; with no space at all, the \"not a member of any space\" card (NoSpace)",
};
/** Pages not on the anatomy yet, with the reason; a stale entry fails. */
const PENDING: Record<string, string> = {};
/** A form page: create, edit, the profile. */
const isForm = (route: string) => /\/(new|edit)$/.test(route) || route === "/me";

/** Every page renders PageHeader; a form page FormFooter. */
function anatomyViolations(fs: F[], noScreen = NO_SCREEN, pending = PENDING): string[] {
  return pages(fs).flatMap((p) => {
    const route = routeOf(p.r);
    if (route in noScreen || route in pending) return [];
    const xs = screenFiles(fs, p);
    const out: string[] = [];
    if (!renders(xs, "PageHeader")) out.push(`${route}: its screen renders no PageHeader`);
    if (isForm(route) && !renders(xs, "FormFooter")) out.push(`${route}: a form page without FormFooter (primary, Back, Cancel)`);
    if (xs.some(({ src }) => /<PageHeader\b/.test(src) && /<ActionMenu\s+label="More actions"/.test(src))) out.push(`${route}: a page-made ⋯ menu; pass destructive actions in PageHeader more`);
    return out;
  });
}
const staleEntries = (fs: F[], list: Record<string, string>) => {
  const routes = new Set(pages(fs).map((p) => routeOf(p.r)));
  return Object.keys(list).filter((r) => !routes.has(r));
};

/** A form's buttons go through FormFooter: no screen lays out FormActions itself (the design system pages show it). */
const formActionsViolations = (fs: F[]) => fs.filter(({ r, src }) => r.startsWith(`${WEB}features/`) && !r.startsWith(`${WEB}features/ds/`) && /<FormActions\b/.test(strip(src)))
  .map(({ r }) => `${r}: FormActions directly; use FormFooter`);

/**
 * A destructive action (deletes, deactivates, revokes, resets, turns off) is an item of a ⋯ menu, never a button of its own: a Button / BlockedButton
 * whose label starts with a destructive verb is reported, unless listed here with its reason.
 */
const DESTRUCTIVE_BUTTON_ALLOWED: Record<string, string> = {
  [`${WEB}features/me/security-panel.tsx`]: "Turn off two-factor authentication: the off switch of the user's own setting, inside its panel; it confirms",
};
const DESTRUCTIVE_LABEL = />\s*(?:\{[^{}]*\}\s*)*(?:Delete|Deactivate|Revoke|Reset|Retire|Remove|End session|Turn off|Disconnect)\b[^<]*<\/(?:Button|BlockedButton)>/;
const destructiveButtons = (fs: F[]) => fs.filter(({ r, src }) => r.startsWith(`${WEB}features/`) && !r.startsWith(`${WEB}features/ds/`) && DESTRUCTIVE_LABEL.test(strip(src))).map(({ r }) => r);

describe("page anatomy (ui-standard §1)", () => {
  it("every page renders PageHeader; form pages FormFooter; no page-made ⋯ menu", () => {
    expect(anatomyViolations(files)).toEqual([]);
  });
  it("the no-screen and pending lists name existing pages, and a pending page is still off the anatomy", () => {
    expect(staleEntries(files, NO_SCREEN)).toEqual([]);
    expect(staleEntries(files, PENDING)).toEqual([]);
    const done = Object.keys(PENDING).filter((route) => anatomyViolations(files, NO_SCREEN, Object.fromEntries(Object.entries(PENDING).filter(([r]) => r !== route))).length === 0);
    expect(done, "on the anatomy now: remove from PENDING").toEqual([]);
  });
  it("no screen lays out FormActions itself", () => {
    expect(formActionsViolations(files)).toEqual([]);
  });
  it("destructive actions are menu items, not buttons (allowlist exact)", () => {
    expect(destructiveButtons(files).filter((r) => !(r in DESTRUCTIVE_BUTTON_ALLOWED))).toEqual([]);
    expect(Object.keys(DESTRUCTIVE_BUTTON_ALLOWED).filter((r) => !destructiveButtons(files).includes(r))).toEqual([]);
  });
});

describe("page anatomy checkers (fixtures)", () => {
  const screen = (name: string, body: string) => f(`${WEB}features/things/${name}.tsx`, body);
  it("a page whose screen (or a file of its folder it imports) renders no PageHeader is reported", () => {
    const fs = [
      f(`${MAIN}things/page.tsx`, `import { ThingsPage } from "@/features/things/things-page";`),
      screen("things-page", `import { Body } from "./body"; <Body />`),
      screen("body", `<PageHeader title="Things" />`),
      f(`${MAIN}other/page.tsx`, `import { Other } from "@/features/things/other";`),
      screen("other", `<Panel />`),
      f(`${MAIN}gone/page.tsx`, `redirect("/")`),
    ];
    expect(anatomyViolations(fs, { "/gone": "redirect" }, {})).toEqual(["/other: its screen renders no PageHeader"]);
  });
  it("a form page without FormFooter, a page-made ⋯ menu", () => {
    const fs = [
      f(`${MAIN}things/new/page.tsx`, `import { NewThing } from "@/features/things/new-thing";`),
      screen("new-thing", `<PageHeader title="New thing" /><FormActions />`),
      f(`${MAIN}things/[id]/page.tsx`, `import { D } from "@/features/things/detail";`),
      screen("detail", `<PageHeader title="x" actions={<ActionMenu label="More actions" actions={[]} />} />`),
    ];
    expect(anatomyViolations(fs, {}, {})).toEqual([
      "/things/new: a form page without FormFooter (primary, Back, Cancel)",
      "/things/[id]: a page-made ⋯ menu; pass destructive actions in PageHeader more",
    ]);
    expect(formActionsViolations(fs)).toEqual([`${WEB}features/things/new-thing.tsx: FormActions directly; use FormFooter`]);
    expect(staleEntries(fs, { "/nothing": "x" })).toEqual(["/nothing"]);
  });
  it("a destructive verb on a Button or BlockedButton is reported; a menu item and other verbs pass", () => {
    const fs = [
      screen("a", `<Button variant="ghost" onClick={() => go()}>Deactivate</Button>`),
      screen("b", `<BlockedButton reason={r}>{busy && <Spinner />}End session</BlockedButton>`),
      screen("c", `<ActionMenu actions={[{ id: "d", label: "Delete user", destructive: true }]} /><Button>Edit user</Button>`),
    ];
    expect(destructiveButtons(fs)).toEqual([`${WEB}features/things/a.tsx`, `${WEB}features/things/b.tsx`]);
  });
});
