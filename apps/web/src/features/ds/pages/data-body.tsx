"use client";

import type { DataField, DataValue } from "@starterkit/shared/data-fields";
import { selectionValues } from "@starterkit/shared/filter-selection";
import { BarChart, BreakdownCard, CHART_HEIGHT, HBarChart, Heatmap } from "@starterkit/ui/charts";
import {
  ActionMenu, Avatar, BlockedButton, BulkActionBar, CategoryChip, type ColumnChoice, ColumnsMenu, ColumnFormatFields, CompareCard, ConfirmActionDialog, CopyValue, DataRegion, DataTable, EditorLayout, FieldList, FilterChecks, FilterLayout, focusBack, InspectorSection,
  LazyMount, Notice, Panel, ProgressBar, RelativeTime, Segmented, SortableList, StatusChip, Toolbar, Truncate, UserCard,
  type Column, type SortDir,
} from "@starterkit/ui/ds";
import { type ColumnFormat, DEFAULT_COLUMN_FORMATS, formatColumnValue } from "@starterkit/ui/lib/column-format";
import { APP_TIME_ZONE_LABEL, formatCompact, formatNumber } from "@starterkit/ui/lib/format";
import { HEALTH, type Health, toStatusTone } from "@starterkit/ui/lib/status";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { HeatmapIcon, MoreIcon, SessionsIcon, UsersIcon } from "@starterkit/ui/ui/icons";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { PermissionMatrix } from "@/components/permission-matrix";
import { AffectGroup } from "../affect/gallery";
import { BREAKDOWN_REQUESTS, BREAKDOWN_ROLES, BREAKDOWN_SIGN_INS, DAYS, HEAT, MATRIX_MODULES, RESULTS, ROWS, type Row, TOP_ERRORS } from "../fixtures";
import { sample } from "../sample-toast";
import { SectionTitle } from "../section-title";
import { useHashScroll } from "../use-hash-scroll";

/** Matrix sample: the viewer holds every permission but role.delete and permission.create (those cells say why). */
const MATRIX_ALLOWED: ReadonlySet<string> = new Set(MATRIX_MODULES.flatMap((m) => m.actions.map((a) => `${m.key}.${a}`))
  .filter((p) => p !== "role.delete" && p !== "permission.create"));
const MATRIX_START = ["user.view", "user.create", "user.edit", "role.view", "role.delete", "audit.view"];

const HEALTHS = ["healthy", "progress", "degraded", "down", "stopped", "unknown"] as const satisfies readonly Health[];
const LEGEND = HEALTHS.map((h) => ({ health: toStatusTone(h), label: HEALTH[h].label, description: HEALTH[h].description }));
const REGION_STATES = ["data", "loading", "empty", "error", "stale"] as const;
const EMPTY = { icon: SessionsIcon, title: "No sessions yet", description: "Sessions appear here after someone signs in." };
const ROLES = [{ value: "", label: "Any" }, { value: "admin", label: "Admin" }, { value: "viewer", label: "Viewer" }] as const;
const STATUS_OPTIONS = [
  { value: "all", label: "All", count: ROWS.length },
  ...(["healthy", "degraded", "down"] as const).map((h) => ({ value: h, label: HEALTH[h].label, count: ROWS.filter((r) => r.status === h).length })),
] as const;

const FullScreenEditor = dynamic(() => import("@starterkit/ui/ds/full-screen-editor").then(module => module.FullScreenEditor), { ssr: false });
const EDITOR_FIELDS = [
  { key: "name", label: "Name", type: "text", sensitive: false, sample: "Alex Morgan" },
  { key: "amount", label: "Amount", type: "number", sensitive: false, sample: 1234.5 },
  { key: "date", label: "Date", type: "date", sensitive: false, sample: "2026-11-05" },
] as const satisfies readonly (DataField & { sample: DataValue })[];
type EditorField = (typeof EDITOR_FIELDS)[number];
type EditorKey = EditorField["key"];
const EDITOR_START: EditorKey[] = ["name", "amount"];

function EditorSample() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState<string[]>(EDITOR_START);
  const [selected, setSelected] = useState<EditorKey>("amount");
  const [formats, setFormats] = useState<Partial<Record<EditorKey, ColumnFormat>>>({ amount: { ...DEFAULT_COLUMN_FORMATS.number, decimals: 2 } });
  const opener = useRef<HTMLButtonElement>(null);
  const field = EDITOR_FIELDS.find(item => item.key === selected)!;
  const columns = order.map(id => EDITOR_FIELDS.find(item => item.key === id)!);
  const groups = [{ label: "Available fields", fields: EDITOR_FIELDS.map(item => ({
    ref: item.key, label: item.label, type: item.type, customer: item.sensitive,
  })) }];
  function close() {
    setOpen(false);
    requestAnimationFrame(() => focusBack(opener.current));
  }

  return (
    <Panel title="Editor layout" description="Add fields, change their order, and format a sample value.">
      <Button ref={opener} type="button" variant="secondary" onClick={() => setOpen(true)}>Open editor example</Button>
      {open && (
        <FullScreenEditor open onOpenChange={next => { if (!next) close(); }} title="Arrange sample columns" description="Changes apply to this example."
          actions={<Button onClick={close}>Done</Button>}>
          <EditorLayout selectionLabel={field.label}
            catalog={<FieldList groups={groups} query={query} onQuery={setQuery} onAdd={key => {
              setOrder(current => current.includes(key) ? current : [...current, key]);
              setSelected(EDITOR_FIELDS.find(item => item.key === key)!.key);
            }} />}
            canvas={<SortableList items={columns} getKey={item => item.key} onReorder={setOrder} renderItem={item => (
              <div className="grid min-w-0 justify-items-start gap-1">
                <Button type="button" size="sm" variant="ghost" aria-pressed={selected === item.key}
                  className="max-w-full aria-pressed:bg-primary-soft aria-pressed:text-primary-ink" onClick={() => setSelected(item.key)}>
                  <span className="truncate">{item.label}</span>
                </Button>
                <span className="max-w-full wrap-anywhere px-2.5 text-body-sm text-fg-3">{formatColumnValue(item.sample, formats[item.key] ?? DEFAULT_COLUMN_FORMATS[item.type])}</span>
              </div>
            )} />}
            inspector={<InspectorSection title="Display">
              <ColumnFormatFields value={formats[selected] ?? DEFAULT_COLUMN_FORMATS[field.type]} sample={field.sample}
                onChange={format => setFormats(current => ({ ...current, [selected]: format }))} />
            </InspectorSection>}
          />
        </FullScreenEditor>
      )}
    </Panel>
  );
}

/** /ds/data below the first screen: the data table with its states, the permission matrix, charts, data compositions, affectUI's content group. */
export function DataSections() {
  useHashScroll();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [role, setRole] = useState("");
  const [server, setServer] = useState({ page: 1, pageSize: 15, sort: { key: "name", dir: "asc" as SortDir } });
  const [perms, setPerms] = useState<ReadonlySet<string>>(() => new Set(MATRIX_START));
  const [hidden, setHidden] = useState<ColumnChoice | undefined>(undefined);
  const [count, setCount] = useState(3), [confirm, setConfirm] = useState(false);
  const [region, setRegion] = useState<(typeof REGION_STATES)[number]>("data");
  const [parts, setParts] = useState<(typeof REGION_STATES)[number]>("data"), [step, setStep] = useState(0);

  const columns: Column<Row>[] = [
    { key: "name", header: "User", sortable: true,
      cell: (r) => (
        <span className="flex min-w-0 max-w-72 items-center gap-2.5">
          <Avatar name={r.name} />
          <span className="grid min-w-0"><Truncate title={r.name}><span className="font-medium text-fg">{r.name}</span></Truncate><span className="truncate font-mono text-caption text-fg-3">{r.email}</span></span>
        </span>
      ) },
    { key: "status", header: "Status", sortable: true, cell: (r) => <StatusChip health={toStatusTone(r.status)} label={HEALTH[r.status].label} description={HEALTH[r.status].description} /> },
    { key: "city", header: "City", sortable: true, cell: (r) => r.city },
    { key: "seen", header: "Last seen", align: "right", cell: (r) => <span className="tabular">{r.lastSeen}</span> },
  ];
  const selectedStatuses = selectionValues(status);
  const rows = ROWS.filter(r => (!selectedStatuses.length || selectedStatuses.includes(r.status)) && (!query.trim() || `${r.name} ${r.email}`.toLowerCase().includes(query.trim().toLowerCase())));

  return (
    <>
      <div id="ds-tables" className="scroll-mt-20"><SectionTitle>Toolbar and data table</SectionTitle></div>
      <FilterLayout search={{ key: "query", label: "Search sample users", placeholder: "Name or email" }} values={{ query, status, role }} defaults={{ query: "", status: "", role: "" }}
        fields={[{ key: "query", label: "Search" }, { key: "status", label: "Status", multiple: true, format: v => STATUS_OPTIONS.find(o => o.value === v)?.label ?? v }, { key: "role", label: "Role", multiple: true }]}
        onApply={v => { setQuery(v.query); setStatus(v.status); setRole(v.role); }}
        filters={(draft, patch) => <>
          <FilterChecks label="Status" value={draft.status} options={STATUS_OPTIONS.filter(option => option.value !== "all")} onChange={status => patch({ status })} />
          <FilterChecks label="Role" value={draft.role} options={ROLES} onChange={role => patch({ role })} />
        </>}>
      {({ summary }) => <Panel flush icon={UsersIcon} title="Users" count="12,345" legend={LEGEND}
        description="Sample data; live filters with selected-option badges and removable chips"
        toolbar={<Toolbar end={<><ColumnsMenu columns={columns} hidden={hidden} onChange={(h) => setHidden(h ?? undefined)} /></>}>{null}</Toolbar>}>
        {summary}
        <DataTable label="Sample users" rowHeight="identity" columns={columns} hidden={hidden} rows={rows.slice(0, server.pageSize)} rowKey={(r) => r.id}
          isSelected={(r) => r.id === "row-2"} empty={EMPTY} sort={server.sort} onSortChange={(sort) => setServer((s) => ({ ...s, page: 1, sort }))}
          paging={{ mode: "server", page: server.page, pageSize: server.pageSize, total: 12_345, maxPage: 1000, pageSizes: [15, 25, 50, 100],
            onPageChange: (p) => setServer((s) => ({ ...s, page: p })), onPageSizeChange: (n) => setServer((s) => ({ ...s, page: 1, pageSize: n })) }}
          rowActions={(r) => <><Button size="sm" variant="ghost">Open</Button><ActionMenu label={`Actions for ${r.name}`} actions={[{ id: "edit", label: "Edit user" }, { id: "delete", label: "Delete user", destructive: true }]} /></>} />
      </Panel>}
      </FilterLayout>
      <Panel flush title="Table states" description="Loading, error and empty">
        <div className="grid divide-y divide-line">
          <DataTable label="Loading sample" columns={columns} hidden={hidden} rows={[]} rowKey={(r) => r.id} loading empty={EMPTY} />
          <DataTable label="Error sample" columns={columns} hidden={hidden} rows={[]} rowKey={(r) => r.id} error={{ title: "Couldn't load users", cause: "The server didn't answer. Try again in a minute." }} empty={EMPTY} />
          <DataTable label="Empty sample" columns={columns} hidden={hidden} rows={[]} rowKey={(r) => r.id} empty={EMPTY} />
        </div>
      </Panel>

      <Panel flush title="Permission matrix" description="Sticky header and module column; on a phone it scrolls inside the card. Press a read-only cell for its reason">
        <PermissionMatrix label="Permissions of Sample role" modules={MATRIX_MODULES} value={perms} allowed={MATRIX_ALLOWED} onChange={(edit) => setPerms((v) => edit(v))} />
      </Panel>

      <SectionTitle>Charts</SectionTitle>
      <div className="grid grid-cols-12 gap-gutter">
        <Panel title="Requests per day" description="Stacked bars · LazyMount" className="col-span-12 md:col-span-6">
          <LazyMount minHeight={CHART_HEIGHT.standard}><BarChart label="Requests per day" categories={DAYS} series={RESULTS} stacked format={formatNumber} /></LazyMount>
        </Panel>
        <Panel title="Top errors" description="Ranking · 7 days" className="col-span-12 md:col-span-6"><HBarChart label="Top errors" items={TOP_ERRORS} format={formatNumber} /></Panel>
        <Panel icon={HeatmapIcon} title="Load heatmap" description="One tile per node" className="col-span-12"><Heatmap label="Load per node" cells={HEAT} /></Panel>
      </div>

      <section id="ds-data" className="grid scroll-mt-20 gap-6" aria-label="Data compositions">
        <Panel title="Notices" description="Color and icon follow the message's purpose">
          <div className="grid gap-3">
            <Notice>Information: this role can view the settings. Changes need the manage permission.</Notice>
            <Notice tone="warn">Warning: the last refresh failed. The previous results are still visible.</Notice>
            <Notice tone="success">Success: your preferences were saved.</Notice>
            <Notice tone="error">Error: the export could not be created. Try again.</Notice>
            <Notice tone="progress">In progress: preparing the export. You can keep working.</Notice>
          </div>
        </Panel>
        <CompareCard title="Profile and directory" sides={["Profile", "Directory"]} rows={[
          { label: "Seats", a: "25", b: "20", delta: "5", differs: true },
          { label: "Email", a: "alex@example.com", b: "alex@example.com", differs: false },
          { label: "Username", a: "alex.morgan", b: "alex.morgan", differs: false },
          { label: "Role", a: <CategoryChip label="Admin" slot={1} />, b: <CategoryChip label="Admin" slot={1} />, differs: false },
        ]} />
        <div className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-2"><UserCard name="Alex Morgan" email="alex@example.com" badges={<CategoryChip label="Admin" slot={1} />} detail="Password + 2FA" activity={`Today, 09:41 ${APP_TIME_ZONE_LABEL}`} actions={<Button variant="ghost" size="icon" aria-label="Sample user actions" onClick={sample}><Icon icon={MoreIcon} /></Button>} /><Panel title="Values and progress"><div className="grid gap-5"><CopyValue label="sample key" value="sample-key-7K2A" /><RelativeTime at={Date.UTC(2026, 10, 7, 2, 41)} now={Date.UTC(2026, 10, 7, 2, 46)} /><ProgressBar label="Import progress" value={64} /><div className="flex items-center gap-3"><Avatar name="Alex Morgan" /><Avatar name="Priya Shah" /><Avatar name="Noor Chen" /></div></div></Panel></div>
        <BulkActionBar selectionLabel={`${count} users selected`} scope="Selection applies to this page. Deactivation requires confirmation." onClear={() => setCount(0)}><BlockedButton reason={count ? null : "Select at least one user."} variant="destructive" onClick={() => setConfirm(true)}>Deactivate sample</BlockedButton><Button variant="secondary" onClick={() => setCount(3)}>Select sample rows</Button></BulkActionBar>
        <ConfirmActionDialog open={confirm} onOpenChange={setConfirm} title={`Deactivate ${count} sample users?`} description="This changes the preview only. In the app, selected users would lose access." impact={[`${count} sample users lose access.`]} reasons={[]} auditFields={false} actionLabel="Deactivate sample users" onConfirm={async () => { setCount(0); setConfirm(false); sample(); }} />
        <EditorSample />
        <Panel title="Data region: five states" toolbar={<div className="scroll-quiet max-w-full overflow-x-auto py-1"><Segmented label="Preview data state" value={region} onChange={setRegion} options={REGION_STATES.map(value => ({ value, label: value }))} /></div>}><DataRegion state={region} empty={{ icon: UsersIcon, title: "No users yet", description: "Users appear after an invitation is accepted." }} onRetry={() => setRegion("data")}><p className="text-body">Sample results stay visible when the source is stale.</p></DataRegion></Panel>
      </section>

      <SectionTitle>Breakdown card</SectionTitle>
      <section className="grid gap-3" aria-label="Breakdown card">
        <div className="flex flex-wrap items-center gap-2">
          <div className="scroll-quiet max-w-full overflow-x-auto py-1"><Segmented label="Preview breakdown state" value={parts} onChange={setParts} options={REGION_STATES.map(value => ({ value, label: value }))} /></div>
          <Button variant="secondary" onClick={() => setStep(s => 1 - s)}>Change sample data</Button>
        </div>
        <div className="grid grid-cols-12 gap-gutter">
          <BreakdownCard className="col-span-12 md:col-span-6" title="Sign-ins by method" description="Last 7 days" unit="sign-ins"
            parts={BREAKDOWN_SIGN_INS[step]!} otherLabel="Other methods" state={parts}
            empty={{ title: "No sign-ins in this time range", description: "Sign-ins appear here after the first one. Try a longer time range." }}
            error={parts === "stale" ? "Showing data from 14:02. Try refreshing." : "The sign-in log did not answer. Try again in a moment."}
            onRetry={() => setParts("data")} />
          {/* Capped width: this card shows a label that does not fit, at every window width. */}
          <BreakdownCard className="col-span-12 max-w-sm md:col-span-6" title="Users by role" unit="users" max={4} parts={BREAKDOWN_ROLES} otherLabel="Other roles"
            empty={{ title: "No users yet", description: "Users appear here after the first invitation is accepted." }} />
          <BreakdownCard className="col-span-12 md:col-span-6" title="Requests by source" description="Today" unit="requests" format={formatCompact} max={3} parts={BREAKDOWN_REQUESTS} otherLabel="Other sources"
            empty={{ title: "No requests today", description: "Requests appear here when a source is called." }} />
        </div>
      </section>

      <AffectGroup id="content" />
    </>
  );
}
