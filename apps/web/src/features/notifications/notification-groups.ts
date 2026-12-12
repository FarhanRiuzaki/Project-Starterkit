import { appDate } from "@starterkit/ui/lib/format";

/** The inbox is already ordered by the server; grouping never reorders within a day. */
export function notificationGroups<T extends { createdAt: string }>(items: T[], now: number) {
  const today = appDate(now);
  const groups = [{ label: "Today", items: [] as T[] }, { label: "Earlier", items: [] as T[] }];
  for (const item of items) groups[appDate(Date.parse(item.createdAt)) === today ? 0 : 1]!.items.push(item);
  return groups.filter(group => group.items.length > 0);
}
