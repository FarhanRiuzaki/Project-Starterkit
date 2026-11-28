"use client";

import Link from "next/link";
import { Panel } from "@starterkit/ui/ds";
import { RankedListIcon } from "@starterkit/ui/ui/icons";
import type { WorkflowDetailDto } from "@starterkit/shared/contracts/workflows";

const LINK = "font-medium text-fg hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
export const rulesHref = (u: { module: string; kind: string }) => `/workflows/rules?change=${encodeURIComponent(`${u.module}.${u.kind}`)}`;

/** The changes whose approval rules pick this workflow, and which of their rules do ("Otherwise" for every other change). */
export function UsedBy({ uses }: { uses: WorkflowDetailDto["usedBy"] }) {
  return (
    <Panel icon={RankedListIcon} title="Used by" count={uses.length}>
      {uses.length ? (
        <ul className="grid gap-2">
          {uses.map((u) => (
            <li key={`${u.module}.${u.kind}`} className="grid gap-0.5 border-b border-line pb-2 last:border-b-0 last:pb-0">
              <Link href={rulesHref(u)} className={LINK}>{u.label}</Link>
              <span className="text-caption text-fg-3">{u.rules.map((r) => (r === "Otherwise" ? "Every other change" : `Rule “${r}”`)).join(", ")}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-body-sm text-fg-3">No approval rule picks it yet. A change appears here once its rules pick this workflow.</p>}
    </Panel>
  );
}
