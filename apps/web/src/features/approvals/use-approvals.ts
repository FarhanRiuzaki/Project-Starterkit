import type { RequestStatus } from "@starterkit/shared/workflows";
import { REQUEST_STATUS_LABEL } from "@starterkit/shared/workflows";
import { statusChips } from "@/lib/shared/categories";

export const requestPage = (id: string) => `/approvals/${encodeURIComponent(id)}`;
export const workflowPage = (id: string) => `/workflows/${encodeURIComponent(id)}`;

/** One mapping for a request's status chip on every approvals screen. */
export const requestChip = statusChips<RequestStatus>({
  pending: ["waiting", REQUEST_STATUS_LABEL.pending], approved: ["done", REQUEST_STATUS_LABEL.approved],
  rejected: ["refused", REQUEST_STATUS_LABEL.rejected], cancelled: ["off", REQUEST_STATUS_LABEL.cancelled],
});
/** The status legend of every card that shows request statuses. */
export const REQUEST_LEGEND = ([
  ["pending", "Its levels are still being decided."], ["approved", "Every level approved (or a Superadmin overrode the rest): the change is made."],
  ["rejected", "Someone at a level rejected it: the change is not made."], ["cancelled", "Its asker withdrew it: the change is not made."],
] as const).map(([k, description]) => ({ ...requestChip(k), description }));

/** How many of a group must approve, in words. */
export const needWords = (n: { kind: string; n?: number }) => (n.kind === "any" ? "Any one of" : n.kind === "all" ? "Everyone in" : `${n.n} of`);
