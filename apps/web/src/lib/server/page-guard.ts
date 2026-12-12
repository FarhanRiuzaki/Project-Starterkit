import "server-only";
import { signInHref } from "@starterkit/ui/lib/safe-path";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { cache } from "react";
import type { SpaceRowDto } from "@starterkit/shared/contracts/spaces";
import type { UserDto } from "@starterkit/shared/contracts/users";
import { isShowcasePath, pagePerm } from "@/lib/shared/nav";
import { spaceDetail } from "@/lib/shared/queries";
import type { PermissionName } from "@starterkit/shared/permissions";
import { backendJson, v1Path } from "./backend";
import { config } from "./config";
import { authContext, getSession } from "./session";

/** Where a user whose password an admin set goes first: Security, with the password form. */
export const OWN_PASSWORD_PAGE = "/me/security";

/**
 * Page guard for server components (layouts, pages). No live session → sign-in, returning to the requested path
 * (proxy.ts sets `x-pathname`; signInHref keeps it only when internal). Missing permission → "Page not found", with
 * no hint that the page exists. Returns what the shell needs: the user, permissions, and the CSRF token. The user and
 * permissions come from authContext (one API call per request, shared with the layout and the title). A user whose
 * password an admin set goes to OWN_PASSWORD_PAGE from every other page (the API refuses the rest meanwhile,
 * `password_change_required`).
 */
export async function requirePagePermission(
  perm: PermissionName | null,
): Promise<{ user: UserDto; perms: PermissionName[]; grantablePermissions: string[]; csrf: string }> {
  const ctx = await authContext();
  if (!ctx) redirect(signInHref((await headers()).get("x-pathname")));
  if (ctx.user.mustChangePassword && ((await headers()).get("x-pathname") ?? "/").split("?")[0] !== OWN_PASSWORD_PAGE) redirect(OWN_PASSWORD_PAGE);
  if (perm && !ctx.perms.includes(perm)) notFound();
  return { ...ctx, csrf: (await getSession()).csrf! };
}

/**
 * Metadata of a guarded page: its own title only for a viewer who may open it (pagePerm of the requested path, and not
 * the catalog while the deployment hides it); for anyone else "Page not found", so neither the 404 answer nor the tab
 * names the page.
 */
export async function guardedTitle(title: string): Promise<Metadata> {
  const path = (await headers()).get("x-pathname") ?? "/";
  if (catalogHidden(path)) return { title: "Page not found" };
  const need = pagePerm(path);
  const ctx = need ? await authContext() : null;
  return { title: !need || ctx?.perms.includes(need) ? title : "Page not found" };
}

/**
 * True on the design-system catalog (/ds and every page below it) while the deployment hides it (config
 * DESIGN_SYSTEM_PAGES): the page answers "Page not found" as a page that doesn't exist does, to anyone, signed in or not.
 * The (main) layout checks it first, before the sign-in redirect and before anything streams (a document load, a full
 * RSC request); each catalog page.tsx checks it through `requireCatalog`.
 */
export const catalogHidden = (pathname: string): boolean => isShowcasePath(pathname) && !config().DESIGN_SYSTEM_PAGES;

/**
 * The page guard of every catalog page.tsx, called first like `requirePagePermission`: "Page not found" while the
 * deployment hides the catalog, before the page returns its screen, so neither the document nor the RSC answer names it.
 * It is the check on a client navigation (the (main) layout doesn't run again); on a document load the (main) layout has
 * already answered the real 404 (this runs inside its loading boundary, after the response has started).
 */
export function requireCatalog(): void {
  if (catalogHidden("/ds")) notFound();
}

/** The space id of a `/spaces/<id>/…` path (query and hash ignored), else null. */
export const spaceIdOf = (pathname: string): string | null => /^\/spaces\/([^/?#]+)/.exec(pathname)?.[1] ?? null;

/**
 * The space as the caller may see it, read once per request (`cache`: the (main) layout, the page and its title share
 * it). Any signed-in user reaches `/spaces/<id>/…` (pagePerm null); the API decides membership: 403 (not a member, no
 * space.view) and 404 (no such space, an id that is not a UUID) both give null, so nothing names a space the caller
 * can't open. Another answer throws (error.tsx).
 */
export const openSpace = cache(async (id: string): Promise<SpaceRowDto | null> => {
  const path = v1Path(spaceDetail(id.toLowerCase()).url);
  if (!path) return null;
  const { status, data } = await backendJson<SpaceRowDto>(path, { token: (await getSession()).token, req: { headers: await headers() } });
  if (status === 403 || status === 404) return null;
  if (status !== 200 || !data) throw new Error(`GET /v1/spaces/:spaceId answered ${status}`);
  return data;
});
