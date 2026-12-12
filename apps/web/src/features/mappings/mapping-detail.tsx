"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { MappingDetailDto, MappingVersionDto, ExecutionDto } from "@starterkit/shared/contracts/mappings";
import {
  CategoryChip,
  ColumnsMenu,
  DataTable,
  ErrorState,
  Notice,
  Panel,
  StatusChip,
  Toolbar,
  type Column,
} from "@starterkit/ui/ds";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { Button } from "@starterkit/ui/ui/button";
import { BranchIcon } from "@starterkit/ui/ui/icons";
import { formatDateTime } from "@starterkit/ui/lib/format";
import { PageHeader } from "@/components/shell/page-header";
import { LoadingShape } from "@/components/route-skeleton";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { api, errorText } from "@/lib/client/api";
import { accessEnded } from "@/lib/client/use-space-catalog";
import { useTableQuery } from "@/lib/client/use-table-query";
import { mappingHref, mappingRoot, mappingExecutions, MAPPINGS_KEY } from "@/lib/shared/queries";
import { executionChip, mappingVersionChip, categoryChip } from "@/lib/shared/categories";
import { MAPPING_EDITOR_SHAPE } from "./shapes";
import { useMappingAccess, useMappingRead } from "./use-mappings";

export function MappingDetail({ space, id }: { space: string; id: string }) {
  const access = useMappingAccess(space),
    url = `${mappingRoot(space)}/${id}`,
    href = `${mappingHref(space)}/${id}`;
  const read = useMappingRead<MappingDetailDto>(url, access.view),
    t = useTableQuery<ExecutionDto, Record<never, string>>(mappingExecutions(space, id), access.view);
  const client = useQueryClient(),
    router = useRouter(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const loading = useDelayedFlag(read.isPending);
  if (accessEnded(t.query.error) || accessEnded(read.error) || (!access.query.isPending && !access.view))
    return <Notice tone="warn">Mapping access is unavailable.</Notice>;
  if (read.error && !read.data)
    return <ErrorState title="Couldn’t open mapping" cause={errorText(read.error)} onRetry={() => void read.refetch()} />;
  if (!read.data) return <LoadingShape sections={MAPPING_EDITOR_SHAPE} shown={loading} />;
  const m = read.data,
    open = m.versions.find((v) => v.status === "draft" || v.status === "in_review");
  async function archive() {
    await api(url, { method: "PATCH", body: JSON.stringify({ archived: !m.archived }) });
    await client.invalidateQueries({ queryKey: MAPPINGS_KEY });
  }
  async function create() {
    setBusy(true);
    try {
      const v = await api<MappingVersionDto>(url + "/draft", { method: "POST" });
      await client.invalidateQueries({ queryKey: MAPPINGS_KEY });
      router.push(`${href}/versions/${v.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const cols: Column<ExecutionDto>[] = [
    {
      key: "createdAt",
      header: "Requested",
      mobile: "title",
      sortable: true,
      cell: (r) => (
        <Link className="font-medium hover:underline" href={`${href}/executions/${r.id}`}>
          {formatDateTime(Date.parse(r.createdAt))}
        </Link>
      ),
    },
    { key: "status", header: "Status", sortable: true, mobile: "meta", cell: (r) => <StatusChip {...executionChip(r.status)} /> },
    {
      key: "environment",
      header: "Environment",
      mobile: "meta",
      cell: (r) => (
        <CategoryChip
          slot={categoryChip("environment", r.environment)}
          label={r.environment === "dev" ? "Development" : "Production"}
        />
      ),
    },
  ];
  return (
    <div className="grid min-w-0 gap-section">
      <PageHeader
        title={m.name}
        description="Versions and execution history"
        actions={
          access.edit && !m.archived && !open ? (
            <Button variant="create" pending={busy} onClick={() => void create()}>
              Create draft
            </Button>
          ) : undefined
        }
        more={
          access.edit
            ? [
                m.archived
                  ? { label: "Restore mapping", onSelect: () => void archive().catch((e) => setError(errorText(e))) }
                  : {
                      label: "Archive mapping",
                      destructive: true,
                      confirm: {
                        title: "Archive mapping?",
                        description: "Drafts and executions will be unavailable until the mapping is restored.",
                        onConfirm: archive,
                      },
                    },
              ]
            : []
        }
      />
      {error && (
        <Notice tone="error" live>
          {error}
        </Notice>
      )}
      <Panel title="Versions" count={m.versions.length}>
        <ul className="grid gap-list">
          {m.versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-3">
              <Button asChild variant="secondary">
                <Link href={`${href}/versions/${v.id}`}>Version {v.version}</Link>
              </Button>
              <StatusChip {...mappingVersionChip(v.status)} />
              <span className="text-caption text-fg-2">Revision {v.revision}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel
        flush
        title="Execution history"
        count={t.count}
        toolbar={
          <Toolbar
            end={
              <>
                <SavedViewsMenu />
                <ColumnsMenu columns={cols} hidden={t.hidden} onChange={t.setHidden} />
              </>
            }
          >
            {null}
          </Toolbar>
        }
      >
        {t.staleError && <Notice tone="warn">{errorText(t.staleError)}</Notice>}
        <DataTable
          label="Executions"
          columns={cols}
          hidden={t.hidden}
          rows={t.rows}
          rowKey={(r) => r.id}
          loading={t.loading}
          sort={t.sort}
          onSortChange={t.onSortChange}
          paging={t.paging}
          empty={{
            icon: BranchIcon,
            title: "No executions yet",
            description: "Requests appear here after someone runs this mapping.",
          }}
          error={
            t.loadError
              ? { title: "Couldn’t load executions", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() }
              : null
          }
        />
      </Panel>
    </div>
  );
}
