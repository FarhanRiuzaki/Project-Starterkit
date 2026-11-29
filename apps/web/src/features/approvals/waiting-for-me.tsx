"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type { ReactNode } from "react";
import { DataTable, Notice, Panel } from "@starterkit/ui/ds";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { ArrowRightIcon, RefreshIcon, SuccessIcon } from "@starterkit/ui/ui/icons";
import { Skeleton } from "@starterkit/ui/ui/skeleton";
import type { ApprovalRowDto } from "@starterkit/shared/contracts/approvals";
import type { Page } from "@starterkit/shared/contracts/common";
import { api, errorText } from "@/lib/client/api";
import { APPROVAL_COLUMNS } from "./approval-columns";
import { ALL_REQUESTS_HREF, WAITING_COPY, WAITING_HREF, WAITING_LABEL, waitingCount, waitingRead, waitingState } from "./waiting";

/** Home shows the oldest few; the queue has the rest. */
const HOME_ROWS = 5;
const HOME_COLUMNS = APPROVAL_COLUMNS.filter((c) => ["label", "requester", "requestedAt", "decision"].includes(c.key));
const OPEN = `Open ${WAITING_LABEL}`;

/**
 * A link in the incomplete notice: under a coarse pointer a 44 px tall touch area (the project's touch rule, base.css)
 * centred on its line, the link's own width (wider than 44 px), drawn by nothing; the notice's text keeps its flow.
 */
const NOTICE_LINK = "relative font-medium text-fg underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary pointer-coarse:before:absolute pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:h-(--touch-min) pointer-coarse:before:-translate-y-1/2";

/** The incomplete answer in words, with its two next steps (`narrow`: the queue's Filters, or on Home a link to it). */
export function IncompleteNotice({ narrow }: { narrow: ReactNode }) {
  const c = WAITING_COPY.incomplete;
  return (
    <Notice>
      <span className="font-medium text-fg">{c.title}.</span> {c.description}{" "}
      <span className="inline-flex flex-wrap gap-x-3">{narrow}<Link href={ALL_REQUESTS_HREF} className={NOTICE_LINK}>All requests</Link></span>
    </Notice>
  );
}

/** One line on Home: nothing waits, still loading, or the read failed. Never taller than this. */
function Line({ children, busy }: { children: ReactNode; busy?: boolean }) {
  return <section aria-label={WAITING_LABEL} aria-busy={busy || undefined} className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-fg-2">{children}</section>;
}

/**
 * Home's "Waiting for me" (D5): the inbox's own first page at `?mine=1` (server-prefetched, authorized by the API like
 * the queue), in the queue's three states: requests to review, nothing (one line), or incomplete (said in words, with
 * Narrow and All requests). A viewer who may see no request gets the one line, like anyone with nothing waiting.
 */
export function WaitingForMe() {
  const w = waitingRead();
  const q = useQuery({ queryKey: w.key, queryFn: () => api<Page<ApprovalRowDto>>(w.url) });
  const d = q.data;
  const loading = useDelayedFlag(!d && !q.error);
  const open = <Button asChild variant="link" size="sm"><Link href={WAITING_HREF}>{OPEN}<Icon icon={ArrowRightIcon} /></Link></Button>;

  if (!d) {
    if (q.error) return (
      <Line><span role="alert">Couldn&apos;t check what waits for your decision. {errorText(q.error)}</span>
        <Button size="sm" variant="secondary" onClick={() => void q.refetch()}><Icon icon={RefreshIcon} />Try again</Button></Line>
    );
    return <Line busy>{loading && <Skeleton className="h-4 w-64" />}</Line>;
  }
  const state = waitingState(d);
  if (state === "empty") return <Line><span>{WAITING_COPY.empty.title}.</span>{open}</Line>;
  const rows = d.items.slice(0, HOME_ROWS);
  return (
    <Panel flush icon={SuccessIcon} title={WAITING_LABEL} count={waitingCount(d)} description={d.total > HOME_ROWS ? `The ${HOME_ROWS} oldest` : undefined} actions={open}>
      {state === "incomplete" && (
        <div className="p-3"><IncompleteNotice narrow={<Link href={WAITING_HREF} className={NOTICE_LINK}>Narrow in {WAITING_LABEL}</Link>} /></div>
      )}
      {rows.length > 0 && (
        <DataTable label={WAITING_LABEL} rowHeight="identity" columns={HOME_COLUMNS} rows={rows} rowKey={(r) => r.id} loading={false}
          empty={{ icon: SuccessIcon, ...WAITING_COPY.empty }} />
      )}
    </Panel>
  );
}
