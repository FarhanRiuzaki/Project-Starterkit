"use client";

import Link from "next/link";
import type { ExecutionDto } from "@starterkit/shared/contracts/mappings";
import { ErrorState, Notice, Panel, StatusChip } from "@starterkit/ui/ds";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { Icon } from "@starterkit/ui/ui/icon";
import { ArrowRightIcon } from "@starterkit/ui/ui/icons";
import { Button } from "@starterkit/ui/ui/button";
import { formatDateTime } from "@starterkit/ui/lib/format";
import { PageHeader } from "@/components/shell/page-header";
import { LoadingShape } from "@/components/route-skeleton";
import { errorText } from "@/lib/client/api";
import { accessEnded } from "@/lib/client/use-space-catalog";
import { mappingHref, mappingRoot } from "@/lib/shared/queries";
import { executionChip } from "@/lib/shared/categories";
import { MAPPING_EDITOR_SHAPE } from "./shapes";
import { useMappingAccess, useMappingRead } from "./use-mappings";

export function ExecutionPage({ space, id, execution }: { space: string; id: string; execution: string }) {
  const access = useMappingAccess(space),
    url = `${mappingRoot(space)}/${id}/executions/${execution}`;
  const read = useMappingRead<ExecutionDto>(url, access.view),
    loading = useDelayedFlag(read.isPending);
  if (accessEnded(read.error) || (!access.query.isPending && !access.view))
    return <Notice tone="warn">Execution access is unavailable.</Notice>;
  if (read.error && !read.data)
    return <ErrorState title="Couldn’t open execution" cause={errorText(read.error)} onRetry={() => void read.refetch()} />;
  if (!read.data) return <LoadingShape sections={MAPPING_EDITOR_SHAPE} shown={loading} />;
  const r = read.data;
  return (
    <div className="grid min-w-0 gap-section">
      <PageHeader
        title="Mapping execution"
        status={<StatusChip {...executionChip(r.status)} />}
        description={`${r.environment === "dev" ? "Development" : "Production"} · ${formatDateTime(Date.parse(r.createdAt))}`}
        actions={
          <Button variant="secondary" pending={read.isFetching} onClick={() => void read.refetch()}>
            Refresh status
          </Button>
        }
      />
      <Panel title="Request outcome">
        <div className="grid justify-items-start gap-list">
          {r.status === "unknown" ? (
            <Notice tone="warn">
              The provider may have performed the operation. Check the outcome with the provider before sending another
              request.
            </Notice>
          ) : (
            <p>
              {
                {
                  queued: "Waiting for a worker.",
                  running: "The worker is processing this request.",
                  failed: "The request failed.",
                  succeeded: "The provider request succeeded.",
                }[r.status]
              }
            </p>
          )}
          {r.operationCallId && (
            <Button variant="link" asChild>
              <Link href={`/integrations/calls?call=${encodeURIComponent(r.operationCallId)}`}>
                View call evidence
                <Icon icon={ArrowRightIcon} />
              </Link>
            </Button>
          )}
          <Button asChild variant="link">
            <Link href={`${mappingHref(space)}/${id}`}>
              View mapping
              <Icon icon={ArrowRightIcon} />
            </Link>
          </Button>
        </div>
      </Panel>
    </div>
  );
}
