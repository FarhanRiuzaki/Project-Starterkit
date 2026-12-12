import type { Section } from "@/components/route-skeleton";
export const MAPPING_LIST_SHAPE: readonly Section[] = [
  { kind: "header", h: 50 },
  { kind: "table", chrome: 144, rows: "page", rowHeight: 48 },
];
export const MAPPING_EDITOR_SHAPE: readonly Section[] = [
  { kind: "header", h: 68 },
  { kind: "bar", h: 36 },
  { kind: "panels", panels: [[12, 480]] },
];
