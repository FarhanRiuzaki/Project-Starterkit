"use client";

import Link from "next/link";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { sameBindingSelection, type Environment } from "@starterkit/shared/integrations";
import type { ConnectorBindingDto, ConnectorDetailDto, ConnectorRowDto } from "@starterkit/shared/contracts/integrations";
import {
  ActionMenu,
  CategoryChip,
  ColumnsMenu,
  DataTable,
  FilterSurface,
  FilterLayout,
  Notice,
  Panel,
  StatusChip,
  Toolbar,
  type Column,
} from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon, ExternalLinkIcon } from "@starterkit/ui/ui/icons";
import { Checkbox } from "@starterkit/ui/ds/checkbox";
import { Choice } from "@/components/editor-fields";
import { LazyConfirmActionDialog } from "@/components/lazy-confirm";
import { PageHeader } from "@/components/shell/page-header";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { useAuth } from "@/lib/client/auth-context";
import { api, ApiError, errorText } from "@/lib/client/api";
import { useTableQuery } from "@/lib/client/use-table-query";
import { accessEnded, useCatalog, useScopedRead, useSpaceAccess } from "@/lib/client/use-space-catalog";
import { categoryChip, statusChip } from "@/lib/shared/categories";
import { adminBindings, bindingPath, connectorDetail, INTEGRATIONS_KEY, MAPPINGS_KEY } from "@/lib/shared/queries";

export function BindingsPage({ space }: { space: string }) {
  const access = useSpaceAccess(space),
    auth = useAuth(),
    client = useQueryClient();
  const allowed = !!access.data?.can.includes("member.manage") && auth.can("integration.manage") && !accessEnded(access.error);
  const edit = allowed && access.data?.status === "active";
  const t = useTableQuery<ConnectorBindingDto, { q: string }>(adminBindings(space), allowed);
  const [form, open] = useState<ConnectorBindingDto | "new" | null>(null),
    [remove, setRemove] = useState<ConnectorBindingDto | null>(null);
  const [formGeneration, setFormGeneration] = useState(0);
  async function changed() {
    open(null);
    await Promise.all([
      client.invalidateQueries({ queryKey: INTEGRATIONS_KEY }),
      client.invalidateQueries({ queryKey: MAPPINGS_KEY }),
    ]);
  }
  if ((!access.isPending && !allowed) || accessEnded(t.query.error))
    return <Notice tone="warn">Connector binding administration is unavailable in this space.</Notice>;
  const cols: Column<ConnectorBindingDto>[] = [
    {
      key: "name",
      header: "Connector",
      mobile: "title",
      sortable: true,
      cell: (r) => (
        <Link href={`/integrations/${r.connectorId}`} className="font-medium hover:underline">
          {r.name}
        </Link>
      ),
    },
    { key: "operations", header: "Allowed operations", mobile: "meta", cell: (r) => r.operationKeys.join(", ") },
    {
      key: "environments",
      header: "Environments",
      mobile: "meta",
      cell: (r) => (
        <span className="flex flex-wrap gap-2">
          {r.environments.map((e) => (
            <CategoryChip key={e} slot={categoryChip("environment", e)} label={e === "dev" ? "Development" : "Production"} />
          ))}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      mobile: "meta",
      cell: (r) => <StatusChip {...statusChip(r.enabled ? "active" : "off", r.enabled ? "Enabled" : "Disabled")} />,
    },
  ];
  return (
    <div className="grid min-w-0 gap-section">
      <PageHeader
        title="Connector bindings"
        description="Choose which published connector operations this space can use."
        actions={
          edit && (
            <Button variant="create-solid" onClick={() => open("new")}>
              <Icon icon={AddIcon} />
              New binding
            </Button>
          )
        }
      />
      {form && edit && (
        <BindingForm
          key={form === "new" ? "new" : form.id + ":" + formGeneration}
          space={space}
          existing={form === "new" ? null : form}
          cancel={() => open(null)}
          reload={async () => {
            const current = await t.query.refetch({ throwOnError: true });
            open(form === "new" ? null : (current.data?.items.find((row) => row.id === form.id) ?? null));
            setFormGeneration((n) => n + 1);
          }}
          changed={changed}
        />
      )}
      <FilterSurface>
        {t.staleError && <Notice tone="warn">{errorText(t.staleError)}</Notice>}
        <FilterLayout
          search={{ key: "q", label: "Search bindings", placeholder: "Connector name" }}
          values={{ q: t.state.q }}
          defaults={{ q: "" }}
          fields={[{ key: "q", label: "Search" }]}
          busy={t.paging.busy}
          onApply={(v, o) => t.set(v, o)}
          filters={() => null}
        >
          {({ summary }) => (
            <Panel
              title="Bindings"
              icon={ExternalLinkIcon}
              flush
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
              {summary}
              <DataTable
                label="Connector bindings"
                columns={cols}
                hidden={t.hidden}
                rows={t.rows}
                rowKey={(r) => r.id}
                rowActions={
                  edit
                    ? (r) => (
                        <ActionMenu
                          label={`Actions for ${r.name}`}
                          actions={[
                            { id: "edit", label: "Edit binding", onSelect: () => open(r) },
                            { id: "remove", label: "Remove binding", destructive: true, onSelect: () => setRemove(r) },
                          ]}
                        />
                      )
                    : undefined
                }
                loading={t.loading}
                sort={t.sort}
                onSortChange={t.onSortChange}
                paging={t.paging}
                empty={{
                  icon: ExternalLinkIcon,
                  title: t.state.q ? "No bindings match" : "No connector bindings",
                  description: "Allow a published connector operation to make it available for mappings.",
                }}
                error={
                  t.loadError
                    ? { title: "Couldn’t load bindings", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() }
                    : null
                }
              />
            </Panel>
          )}
        </FilterLayout>
      </FilterSurface>
      {remove && edit && (
        <LazyConfirmActionDialog
          open
          onOpenChange={(v) => {
            if (!v) setRemove(null);
          }}
          title="Remove binding?"
          description={remove.name}
          impact={["This space will lose the selected connector operations."]}
          reasons={[]}
          destructive
          auditFields={false}
          actionLabel="Remove binding"
          onConfirm={async () => {
            await api(bindingPath(space) + "/" + remove.id, { method: "DELETE" });
            setRemove(null);
            await changed();
          }}
        />
      )}
    </div>
  );
}
function BindingForm({
  space,
  existing,
  cancel,
  changed,
  reload,
}: {
  space: string;
  existing: ConnectorBindingDto | null;
  cancel: () => void;
  changed: () => Promise<void>;
  reload: () => Promise<void>;
}) {
  const connectors = useCatalog<ConnectorRowDto>(INTEGRATIONS_KEY, "/api/integrations/connectors", !existing);
  const [id, select] = useState(existing?.connectorId ?? ""),
    [keys, setKeys] = useState<string[]>(existing?.operationKeys ?? []);
  const [dev, setDev] = useState(existing?.environments.includes("dev") ?? true),
    [prod, setProd] = useState(existing?.environments.includes("prod") ?? false),
    [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const read = connectorDetail(id),
    detail = useScopedRead<ConnectorDetailDto>(read.key, read.url, !!id);
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const environments: Environment[] = [];
  if (dev) environments.push("dev");
  if (prod) environments.push("prod");
  const keysChanged = !existing || !sameBindingSelection(keys, existing.operationKeys);
  const envChanged = !existing || !sameBindingSelection(environments, existing.environments);
  const enabledChanged = !existing || enabled !== existing.enabled;
  const disableOnly = !!existing && !enabled && enabledChanged && !keysChanged && !envChanged;
  async function save() {
    setBusy(true);
    setError("");
    try {
      const url = existing ? `${bindingPath(space)}/${existing.id}` : bindingPath(space);
      await api(url, {
        method: existing ? "PATCH" : "POST",
        body: JSON.stringify(
          existing
            ? {
                expected: {
                  operationKeys: existing.operationKeys,
                  environments: existing.environments,
                  enabled: existing.enabled,
                },
                ...(keysChanged && { operationKeys: keys }),
                ...(envChanged && { environments }),
                ...(enabledChanged && { enabled }),
              }
            : { connectorId: id, operationKeys: keys, environments, enabled },
        ),
      });
      await changed();
    } catch (e) {
      setError(errorText(e));
      setStale(!!existing && e instanceof ApiError && e.status === 409);
    } finally {
      setConfirm(false);
      setBusy(false);
    }
  }
  const ops = detail.error ? [] : (detail.data?.published?.spec.operations ?? []);
  const obsolete = detail.data && !detail.error ? keys.filter((key) => !ops.some((op) => op.key === key)) : [];
  const hasChanges = keysChanged || envChanged || enabledChanged;
  const requiresPublishedKeys = keysChanged || (enabledChanged && enabled);
  const invalidSelection = !keys.length || !id || environments.length === 0;
  const unavailableSettings = !!detail.error || (requiresPublishedKeys && obsolete.length > 0);
  const productionChange =
    enabled &&
    prod &&
    (!existing?.enabled || !existing.environments.includes("prod") || keys.some((k) => !existing.operationKeys.includes(k)));
  return (
    <Panel title={existing ? "Edit binding" : "New binding"}>
      <div className="grid min-w-0 gap-list">
        {existing ? (
          <h3 className="text-label">{existing.name}</h3>
        ) : (
          <Choice
            label="Published connector"
            value={id}
            options={[
              ["", "Choose a connector"],
              ...(connectors.error ? [] : (connectors.data ?? []))
                .filter((c) => c.published && !c.disabled)
                .map((c) => [c.id, c.name] as const),
            ]}
            onChange={(v) => {
              select(v);
              setKeys([]);
            }}
          />
        )}
        {detail.error || connectors.error ? <Notice tone="error">{errorText(detail.error ?? connectors.error)}</Notice> : null}
        <fieldset className="grid min-w-0 gap-2">
          <legend className="text-label">Allowed operations</legend>
          {obsolete.map((key) => (
            <label key={key} className="flex items-center gap-2">
              <Checkbox checked label={key + " (unavailable)"} onToggle={() => setKeys(keys.filter((k) => k !== key))} />
              {key} (unavailable)
            </label>
          ))}
          {ops.map((o) => (
            <label key={o.key} className="flex items-center gap-2">
              <Checkbox
                checked={keys.includes(o.key)}
                label={o.name}
                onToggle={() => setKeys(!keys.includes(o.key) ? [...keys, o.key] : keys.filter((k) => k !== o.key))}
              />
              {o.name}
            </label>
          ))}
        </fieldset>
        <fieldset className="flex flex-wrap gap-3">
          <legend className="text-label">Allowed environments</legend>
          <label className="flex items-center gap-2">
            <Checkbox checked={dev} label="Development" onToggle={() => setDev(!dev)} />
            Development
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={prod} label="Production" onToggle={() => setProd(!prod)} />
            Production
          </label>
        </fieldset>
        <label className="flex items-center gap-2">
          <Checkbox checked={enabled} label="Enable binding" onToggle={() => setEnabled(!enabled)} />
          Enable binding
        </label>
        {error && (
          <Notice tone="error" live>
            {error}
          </Notice>
        )}
        {stale && (
          <Button variant="secondary" onClick={() => void reload().catch((e) => setError(errorText(e)))}>
            Reload current binding
          </Button>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="edit"
            pending={busy}
            disabled={stale || invalidSelection || !hasChanges || (!disableOnly && unavailableSettings)}
            onClick={() => (productionChange ? setConfirm(true) : void save())}
          >
            Save binding
          </Button>
          <Button variant="secondary" onClick={cancel}>
            Cancel
          </Button>
        </div>
        {confirm && (
          <LazyConfirmActionDialog
            open
            onOpenChange={setConfirm}
            title="Enable production operations?"
            description={detail.data?.name ?? "Connector binding"}
            reasons={[]}
            auditFields={false}
            impact={keys.map((k) => `Allow production use of ${k} in this space.`)}
            actionLabel="Enable production"
            onConfirm={save}
          />
        )}
      </div>
    </Panel>
  );
}
