import { permissionLabel } from "@starterkit/shared/permissions";
import type { CategorySlot, StatusChipProps } from "@starterkit/ui/ds";
import { type Health, type StatusTone, toStatusTone } from "@starterkit/ui/lib/status";
import type { Environment } from "@starterkit/shared/integrations";
import type { SpaceRole } from "@starterkit/shared/spaces";

/**
 * Status chips by meaning: every status, state or result chip takes its colour from this one map, through
 * `statusTone(meaning)` or `statusChip(meaning, label)`, never a tone literal (architecture.test "status chips take
 * their tone from the shared map"). The meaning, not the word on the chip: "Waiting to send" is `queued`. Green = it
 * worked or it is on; red = it failed; amber = it needs a look; grey = nothing happened or it is off on purpose; blue =
 * under way or open; unknown = no data to judge.
 */
const TONE_OF = {
  healthy: ["success", "healthy", "active", "live", "published", "done", "on", "set", "ready"],
  down: ["error", "failed", "timeout", "refused", "not_sent", "down", "missing"],
  degraded: ["warning", "degraded", "stale", "late", "out_of_date", "check", "sent_back", "unanswered"],
  stopped: ["nothing", "idle", "skipped", "off", "paused", "draft", "retired", "superseded", "inactive", "archived", "expired", "not_live", "signed_out"],
  progress: ["in_progress", "queued", "sending", "open", "running", "loading", "in_review", "waiting"],
  unknown: ["unknown", "no_data"],
} as const satisfies Record<Health, readonly string[]>;
export type StatusMeaning = (typeof TONE_OF)[Health][number];
export const STATUS_TONE = Object.fromEntries(Object.entries(TONE_OF).flatMap(([tone, ms]) => ms.map((m) => [m, toStatusTone(tone as Health)]))) as Record<StatusMeaning, StatusTone>;
/** The tone of a meaning: the only way a screen gets a `StatusTone` (the type StatusChip takes). */
export const statusTone = (meaning: StatusMeaning): StatusTone => STATUS_TONE[meaning];
export type StatusChipData = { health: StatusTone; label: string };
export const statusChip = (meaning: StatusMeaning, label: string): StatusChipData => ({ health: STATUS_TONE[meaning], label });
/**
 * A domain's chips from one table, key → [meaning, label], so the colour and the words of a status sit on one row and
 * a caller passes only the domain's key (`projectChip("archived")`), never a meaning and a label it paired itself.
 */
export function statusChips<K extends string>(table: Record<K, readonly [StatusMeaning, string]>): (key: K) => StatusChipData {
  return (key) => statusChip(table[key][0], table[key][1]);
}

/**
 * Categorical values as chips (design-system.md §5.8 "Categories"): a status is a StatusChip (above); every other set
 * of values is a CategoryChip whose hue comes from this one map, so the same value has the same colour on every
 * screen. Within a set every value has a hue of its own; the plain or starting member is neutral. Sets that are all
 * neutral need no entry here: pass `slot="neutral"`. Roles keep their chart slots, apart from the green and amber of
 * the status pills beside them (Superadmin violet, Admin blue, Viewer grey: design-system §3.3). Space roles take the
 * category hues, apart from the app roles' chart slots.
 */
export const MAPPING_MODE_LABEL = { mapped: "Mapped", fixed: "Fixed", automatic: "Automatic" } as const;
export const executionChip = statusChips({ queued: ["queued","Queued"], running: ["running","Running"], succeeded: ["success","Succeeded"], failed: ["failed","Failed"], unknown: ["unknown","Unknown"] });
export const mappingVersionChip = statusChips({ draft: ["draft","Draft"], in_review: ["in_review","In review"], published: ["published","Published"], retired: ["retired","Retired"] });

export const CATEGORIES = {
  mappingMode: { mapped: "neutral", fixed: "teal", automatic: "violet" } satisfies Record<keyof typeof MAPPING_MODE_LABEL, CategorySlot>,
  role: { Superadmin: 4, Admin: 1, Viewer: "neutral" },
  spaceRole: { space_admin: "violet", maker: "teal", checker: "pink", viewer: "neutral" } satisfies Record<SpaceRole, CategorySlot>,
  environment: { dev: "neutral", prod: "violet" } satisfies Record<Environment, CategorySlot>,
} as const satisfies Record<string, Record<string, CategorySlot>>;

export type CategoryDomain = keyof typeof CATEGORIES;

/** The chip slot of `value` in `domain`, or `fallback` (neutral) for a value the map doesn't know. */
export function categoryChip(domain: CategoryDomain, value: string, fallback: CategorySlot = "neutral"): CategorySlot {
  const map: Record<string, CategorySlot> = CATEGORIES[domain];
  return Object.hasOwn(map, value) ? map[value]! : fallback;
}

/** A chip's content: a status as a StatusChip, any other value as a CategoryChip (`components/state-chip.tsx` draws either). */
export type Chip = { health: StatusChipProps["health"]; label: string } | { slot: CategorySlot; label: string };

/** The action text used in a role picker and permission confirmation. */
export function permissionActionLabel(permission: string): string {
  if (permission === "member.manage") return "Manage members";
  const [module, action] = permission.split(".");
  return action && module ? `${permissionLabel(action.replaceAll("_", " "))} ${module}` : permission;
}
