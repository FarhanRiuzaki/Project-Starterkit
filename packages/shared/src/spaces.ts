// Space roles: a user may hold several in one space. Zod-free for client code.

/** Stable role identity, including the legacy space keys and UUIDs. */
export const ROLE_KEY = /^[a-z0-9_-]{2,40}$/;
export type RoleKey = string;

export const SPACE_ROLES = ["space_admin", "maker", "checker", "viewer"] as const;
export type SpaceRole = (typeof SPACE_ROLES)[number];

/**
 * Who may do each space action: the API's `{ space }` guards name these lists (or SPACE_ROLES, any member), so a screen
 * that offers an action reads the same list as the route it calls (`apps/api/test/architecture/space-guards.test.ts`:
 * every list guards a route).
 */
export const SPACE_ACTION = {
  /** The space's name and status, its members and their roles (with `or: "space.manage"`). */
  manageMembers: ["space_admin"],
} as const satisfies Record<string, readonly SpaceRole[]>;
export type SpaceAction = keyof typeof SPACE_ACTION;
/** Whether one of `roles` (the caller's in a space) may do `action`: exactly the roles its API guard lets in. */
export const mayDo = (roles: readonly string[], action: SpaceAction): boolean =>
  roles.some((r) => (SPACE_ACTION[action] as readonly string[]).includes(r));

export const SPACE_STATUSES = ["active", "archived"] as const;
export type SpaceStatus = (typeof SPACE_STATUSES)[number];
export const SPACE_NAME_MAX = 100;
/** A space code: 2–32 of a-z, 0-9 and "-" (sent in any case, stored lower case). */
export const SPACE_CODE = /^[a-z0-9-]{2,32}$/;

export const ROLE_LABEL: Record<SpaceRole, string> = { space_admin: "Space admin", maker: "Maker", checker: "Checker", viewer: "Viewer" };
export const ROLE_DESCRIPTION: Record<SpaceRole, string> = {
  space_admin: "Manages the space and its members: adds and removes members and changes their roles.",
  maker: "Creates and edits the space's records and sends them for approval.",
  checker: "Approves or rejects what someone else made.",
  viewer: "Reads the space's records.",
};

/** Why a member action is off: the role checklist and the members page show it. */
export const LAST_SPACE_ADMIN = "A space needs at least one space admin.";
