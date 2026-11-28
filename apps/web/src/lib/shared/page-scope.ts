import { NAV, onItem } from "./nav";

export type GuardedSpace = { id: string; name: string };

/**
 * Destination scope comes from navigation, not the remembered space. New organization entries and subpages inherit
 * it; personal, mixed-scope (Approvals) and unknown destinations say nothing. Space names come from openSpace's
 * successful guard, so direct links work even beyond the switcher's first 100 spaces.
 */
export function destinationScope(path: string, space: GuardedSpace | null): string | null {
  const item = NAV.find((n) => onItem(path, n));
  if (!item) return null;
  if (item.space) return space && path.startsWith(`/spaces/${encodeURIComponent(space.id)}/`) ? `Space: ${space.name}` : null;
  return item.group !== "personal" && (item.perm !== null || item.href === "/") ? "Organization-wide" : null;
}
