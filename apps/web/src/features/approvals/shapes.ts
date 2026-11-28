import type { Section } from "@/components/route-skeleton";

// Loading shapes of the approvals screens, apart from them so a loading.tsx never pulls a screen's code into the first load.

/** /approvals and /workflows: the header and the table. */
export const APPROVALS_SHAPE: readonly Section[] = [{ kind: "header", h: 68 }, { kind: "table", chrome: 144, rows: "page", rowHeight: 56 }];
export const LIBRARY_SHAPE = APPROVALS_SHAPE;
/** /approvals/[id]: the header, the chain beside the request's facts. */
export const REQUEST_SHAPE: readonly Section[] = [{ kind: "header", h: 68 }, { kind: "panels", panels: [[6, 420], [6, 300]] }];
/** /workflows/[id]: the header, the chain beside Used by. */
export const LIBRARY_EDITOR_SHAPE: readonly Section[] = [{ kind: "header", h: 68 }, { kind: "panels", panels: [[6, 520], [6, 260]] }];
/** /workflows/rules: the header and the triggers. */
export const RULES_SHAPE: readonly Section[] = [{ kind: "header", h: 68 }, { kind: "panels", panels: [[12, 360]] }];
