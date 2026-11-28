import type { Section } from "@/components/route-skeleton";

// Loading shapes of this feature's screens: imported by each route's loading.tsx and by the screen itself (LoadingShape),
// kept apart so a loading.tsx never pulls a screen's code into the route's first load.

/**
 * Loading shape of /users/[id] (its loading.tsx uses the same list) in the loaded page's order (ui-standard §1b) with its
 * section heights at the 1440 px reference width (components/route-skeleton): the two detail cards, spaces, sessions,
 * trusted devices, effective permissions, activity. An empty section loads to one line; the shape learns that height.
 */
export const USER_DETAIL_SHAPE: readonly Section[] = [
  { kind: "header", h: 50 },
  { kind: "panels", panels: [[6, 211], [6, 211]] },
  { kind: "table", chrome: 154, rows: 2, rowHeight: 44, perm: "space.view" }, // Spaces
  { kind: "table", chrome: 154, rows: 3, rowHeight: 44 },
  { kind: "table", chrome: 154, rows: 1, rowHeight: 44 }, // Trusted devices
  { kind: "panels", panels: [[12, 376]] }, // Effective permissions
  { kind: "table", chrome: 96, rows: 2, rowHeight: 44, perm: "audit.view" },
];
/** Loading shapes (their routes' loading.tsx use the same lists), section heights at the 1440 px reference width. */
export const CREATE_USER_SHAPE: readonly Section[] = [{ kind: "header", h: 50 }, { kind: "panels", panels: [[12, 873]] }];
export const EDIT_USER_SHAPE: readonly Section[] = [{ kind: "header", h: 50 }, { kind: "panels", panels: [[12, 556]] }];
