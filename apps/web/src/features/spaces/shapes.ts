import type { Section } from "@/components/route-skeleton";

// Loading shapes of this feature's screens, imported by each route's loading.tsx and by components/route-shapes.ts.

/** /spaces/[spaceId]/members at the 1440 px reference width: header and members table. */
export const MEMBERS_SHAPE: readonly Section[] = [
  { kind: "header", h: 50 },
  { kind: "table", chrome: 144, rows: "page", rowHeight: 52 },
];
