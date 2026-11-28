"use client";

import Link from "next/link";
import { type Column, RelativeTime, StatusChip, Truncate } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { ArrowRightIcon } from "@starterkit/ui/ui/icons";
import type { ApprovalRowDto } from "@starterkit/shared/contracts/approvals";
import { requestChip, requestPage } from "./use-approvals";

const LINK = "font-medium text-fg hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

/** Where a request is in its chain: "Archive check · level 1 of 2". */
export const chainText = (r: Pick<ApprovalRowDto, "workflowName" | "level" | "status">) =>
  r.status === "pending" ? `${r.workflowName} · level ${r.level.at} of ${r.level.of}` : r.workflowName;

/**
 * Columns of the approvals inbox: the change (its subject and what is asked), its status, its workflow and level, who
 * asked, since when, and who it waits for (Review when it is the viewer, else why not). Asked and subject sort
 * (APPROVAL_SORTS).
 */
export const APPROVAL_COLUMNS: Column<ApprovalRowDto>[] = [
  { key: "label", header: "Change", sortable: true, mobile: "title", className: "min-w-48", cell: (r) => (
    <span className="grid min-w-0 max-w-80">
      <Truncate title={r.subject.label}><Link href={requestPage(r.id)} className={LINK}>{r.subject.label}</Link></Truncate>
      <span className="truncate text-caption text-fg-3">{r.trigger}</span>
    </span>
  ) },
  { key: "status", header: "Status", mobile: "meta", cell: (r) => { const c = requestChip(r.status); return <StatusChip health={c.health} label={c.label} />; } },
  { key: "workflow", header: "Workflow", mobile: "meta", className: "max-w-56", cell: (r) => <span className="block truncate" title={chainText(r)}>{chainText(r)}</span> },
  { key: "requester", header: "Asked by", mobile: "meta", cell: (r) => r.requester?.name ?? <span className="text-fg-3">A removed user</span> },
  { key: "requestedAt", header: "Asked", sortable: true, mobile: "meta", className: "whitespace-nowrap", cell: (r) => <RelativeTime at={Date.parse(r.requestedAt)} /> },
  { key: "decision", header: "Waiting for", mobile: "meta", hideable: false, className: "min-w-48", cell: (r) => r.blocked
    ? <span className="text-body-sm text-fg-3">{r.blocked}</span>
    : <span className="flex items-center gap-2">You<Button asChild variant="link" size="sm"><Link href={requestPage(r.id)}>Review<Icon icon={ArrowRightIcon} /></Link></Button></span> },
];
