// Approval workflows (DEC-052, from the product fork), zod-free: the limits, the chain shape and the pure helpers the API
// and the editors share. A workflow = named chain of levels; a level passes when every group in it has its approvals
// (any / all / N of its eligible people). Which workflow a module's change takes is its trigger's binding (rules on
// the fields the trigger describes, conditions.ts). No space owns a workflow; a space's request counts only that
// space's members (a group may name a space role, SPACE_ROLE_TOKENS).

import { ROLE_KEY, ROLE_LABEL, SPACE_ROLES, type SpaceRole } from "./spaces";

export const LEVELS_MAX = 5;
export const GROUPS_MAX = 4;
export const PEOPLE_MAX = 20;
export const RULES_MAX = 20;
export const NAME_MAX = 80;
export const NOTE_MAX = 1000;
export const OVERRIDE_REASON_MAX = 500;

export type Need = { kind: "any" } | { kind: "all" } | { kind: "count"; n: number };
/** Who approves a group: holders of these roles (by name) and these users. */
export type Group = { roles: string[]; users: string[]; need: Need };
export type Level = { name: string; groups: Group[] };
export type Chain = { name: string; levels: Level[] };

/**
 * A group may name a space role as `space:<role>` ("space:checker"): in a space's request, the members holding that
 * role in that space; in a global request, nobody. Any other entry is a global role's name.
 */
export const SPACE_ROLE_TOKENS = SPACE_ROLES.map((r) => `space:${r}`);
/** The syntactic space key. The API also checks the catalog for historical prefixed global names. */
export const spaceRoleOf = (entry: string): string | null => {
  const r = entry.startsWith("space:") ? entry.slice(6) : null;
  return r && ROLE_KEY.test(r) ? r : null;
};
/** A group entry in words: a global role's name, or "Checker in the space". */
export const roleLabel = (entry: string): string => {
  const r = spaceRoleOf(entry);
  return r && Object.hasOwn(ROLE_LABEL, r) ? `${ROLE_LABEL[r as SpaceRole]} in the space` : entry;
};

/** A trigger's key: `<module>.<kind>` ("projects.archive"). */
export const TRIGGER_KEY = /^[a-z][a-z0-9_]{0,39}\.[a-z][a-z0-9_]{0,39}$/;
export const triggerKey = (module: string, kind: string) => `${module}.${kind}`;

export const REQUEST_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" };

/**
 * How many approvals a group still needs, given the people who may approve it now (`eligible`, the requester and
 * people who decided this request already left out) and the approvals it has. `all` = every eligible person, at
 * least one; `count` never more than can be found (the editor warns, the request is refused: `short`).
 */
export function groupNeeds(need: Need, eligible: number, approvals: number): { left: number; short: boolean } {
  const want = need.kind === "any" ? 1 : need.kind === "all" ? Math.max(1, eligible + approvals) : need.n;
  return { left: Math.max(0, want - approvals), short: eligible + approvals < want };
}

/** A group's need in words: "1 of", "all of", "3 of". */
export const needText = (n: Need) => (n.kind === "any" ? "1 of" : n.kind === "all" ? "all of" : `${n.n} of`);
/** A level as the inbox names it: "Level 2 (Finance head)". */
export const levelLabel = (l: Pick<Level, "name">, i: number) => `Level ${i + 1}${l.name ? ` (${l.name})` : ""}`;
