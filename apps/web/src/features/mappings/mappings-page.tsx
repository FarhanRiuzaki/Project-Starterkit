"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { MappingDetailDto, MappingDto, MappingSpec } from "@starterkit/shared/contracts/mappings";
import {
  ColumnsMenu,
  DataTable,
  FilterLayout,
  FilterSurface,
  Notice,
  Panel,
  StatusChip,
  Toolbar,
  type Column,
} from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon, BranchIcon } from "@starterkit/ui/ui/icons";
import { formatDateTime } from "@starterkit/ui/lib/format";
import { Choice, TextField } from "@/components/editor-fields";
import { PageHeader } from "@/components/shell/page-header";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { api, errorText } from "@/lib/client/api";
import { accessEnded } from "@/lib/client/use-space-catalog";
import { useTableQuery } from "@/lib/client/use-table-query";
import { mappingHref, mappingsList } from "@/lib/shared/queries";
import { statusChip } from "@/lib/shared/categories";
import { operationChoices } from "./mapping-model";
import { useMappingAccess, useMappingCatalog } from "./use-mappings";

export function MappingsPage({ space }: { space: string }) {
  const access = useMappingAccess(space),
    router = useRouter(),
    root = mappingHref(space);
  const t = useTableQuery<MappingDto, { q: string }>(mappingsList(space), access.view);
  const [creating, create] = useState(false),
    [name, setName] = useState(""),
    [src, setSrc] = useState(""),
    [operation, setOperation] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const { sources, bindings } = useMappingCatalog(space, access.edit && creating);
  const options = operationChoices(bindings.error ? [] : (bindings.data ?? [])),
    op = options.find((o) => o.id === operation) ?? options[0];
  const sourceRows = sources.error ? [] : (sources.data ?? []);
  const source = sourceRows.find((s) => JSON.stringify([s.key, s.version]) === src) ?? sourceRows[0];
  async function save() {
    if (!name.trim() || !source || !op || busy) return;
    setBusy(true);
    setError("");
    const spec: MappingSpec = {
      schemaVersion: 1,
      source: { key: source.key, version: source.version },
      operation: op.pin,
      fields: {},
      lookups: [],
    };
    try {
      const r = await api<MappingDetailDto>(mappingsList(space).path, { method: "POST", body: JSON.stringify({ name, spec }) });
      router.push(`${root}/${r.id}/versions/${r.versions[0]!.id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  if (accessEnded(t.query.error) || (!access.query.isPending && !access.view))
    return (
      <Notice tone="warn">
        {access.query.error ? errorText(access.query.error) : "You no longer have access to mappings in this space."}
      </Notice>
    );
  const columns: Column<MappingDto>[] = [
    {
      key: "name",
      header: "Mapping",
      sortable: true,
      mobile: "title",
      cell: (r) => (
        <Link className="font-medium hover:underline" href={`${root}/${r.id}`}>
          {r.name}
        </Link>
      ),
    },
    {
      key: "status",
      header: "Status",
      mobile: "meta",
      cell: (r) => <StatusChip {...statusChip(r.archived ? "archived" : "active", r.archived ? "Archived" : "Available")} />,
    },
    { key: "createdAt", header: "Created", sortable: true, mobile: "meta", cell: (r) => formatDateTime(Date.parse(r.createdAt)) },
  ];
  return (
    <div className="grid min-w-0 gap-section">
      <PageHeader
        title="API mappings"
        description="Map source fields to connector operations available in this space."
        actions={
          access.edit && (
            <Button variant="create-solid" onClick={() => create(true)}>
              <Icon icon={AddIcon} />
              New mapping
            </Button>
          )
        }
        more={access.bindings ? [{ label: "Manage bindings", href: `${root}/bindings` }] : []}
      />
      {creating && access.edit && (
        <Panel title="New mapping">
          <form
            className="grid min-w-0 gap-list"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <TextField label="Mapping name" value={name} maxLength={120} onChange={setName} />
            <Choice
              label="Source"
              value={source ? JSON.stringify([source.key, source.version]) : ""}
              options={sourceRows.map((s) => [JSON.stringify([s.key, s.version]), s.label])}
              onChange={setSrc}
            />
            <Choice
              label="Connector operation"
              value={op?.id ?? ""}
              options={options.map((o) => [o.id, o.label])}
              onChange={setOperation}
            />
            {bindings.data && !op && (
              <Notice>
                No eligible operations are available. An integration manager can allow a published operation for this space.
              </Notice>
            )}
            {bindings.data
              ?.filter((b) => b.enabled)
              .flatMap((b) =>
                b.operations.flatMap((o) =>
                  o.problems.map((p, i) => (
                    <Notice key={b.id + o.key + i} tone="warn">
                      {b.name} · {o.name} · {p.path} · {p.message}
                    </Notice>
                  )),
                ),
              )}
            {!!(error || sources.error || bindings.error) && (
              <Notice live tone="error">
                {error || errorText(sources.error ?? bindings.error)}
              </Notice>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="create" pending={busy} disabled={!op || !source || !name.trim()}>
                Create draft
              </Button>
              <Button type="button" variant="secondary" onClick={() => create(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      <FilterSurface>
        {t.staleError && <Notice tone="warn">{errorText(t.staleError)}</Notice>}
        <FilterLayout
          search={{ key: "q", label: "Search mappings", placeholder: "Mapping name" }}
          values={{ q: t.state.q }}
          defaults={{ q: "" }}
          fields={[{ key: "q", label: "Search" }]}
          busy={t.paging.busy}
          onApply={(v, o) => t.set(v, o)}
          filters={() => null}
        >
          {({ summary }) => (
            <Panel
              title="Mappings"
              count={t.count}
              icon={BranchIcon}
              flush
              toolbar={
                <Toolbar
                  end={
                    <>
                      <SavedViewsMenu />
                      <ColumnsMenu columns={columns} hidden={t.hidden} onChange={t.setHidden} />
                    </>
                  }
                >
                  {null}
                </Toolbar>
              }
            >
              {summary}
              <DataTable
                label="Mappings"
                columns={columns}
                hidden={t.hidden}
                rows={t.rows}
                rowKey={(r) => r.id}
                loading={t.loading}
                sort={t.sort}
                onSortChange={t.onSortChange}
                paging={t.paging}
                empty={{
                  icon: BranchIcon,
                  title: t.state.q ? "No mappings match" : "No mappings yet",
                  description: t.state.q
                    ? "Change the search to see other mappings."
                    : "Create a draft to map fields to an allowed operation.",
                }}
                error={
                  t.loadError
                    ? { title: "Couldn’t load mappings", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() }
                    : null
                }
              />
            </Panel>
          )}
        </FilterLayout>
      </FilterSurface>
    </div>
  );
}
