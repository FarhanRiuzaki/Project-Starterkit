import type { Section } from "@/components/route-skeleton";

export const REPORT_LIST_SHAPE: readonly Section[] = [
  { kind: "header", h: 50 }, { kind: "bar", h: 32 }, { kind: "table", chrome: 144, rows: "page", rowHeight: 48 },
];
export const REPORT_DETAIL_SHAPE: readonly Section[] = [
  { kind: "header", h: 68 }, { kind: "panels", panels: [[12, 240]] },
];
export const DESIGNER_SHAPE: readonly Section[] = [
  { kind: "header", h: 68 }, { kind: "bar", h: 36 }, { kind: "panels", panels: [[12, 500]] },
];
