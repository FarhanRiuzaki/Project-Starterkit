# Add a guarded list and detail, using Projects

Projects is the existing reference, not a folder to overwrite. This walkthrough follows its seams in build order.
Read the authoritative [module recipe](../AGENTS.md#13-how-to-add-a-module),
[boundaries](../AGENTS.md#1-repo-map-and-layers), [API rules](../AGENTS.md#12-backend-appsapi),
[security cases](../AGENTS.md#4-hardening-and-pentest-checklist) and [UI rules](../AGENTS.md#7-ui-standard).
Paths below are relative to the repository root; excerpts are slices of the named files, not complete replacement files.

For a small rehearsal, add read-only Notes: plural `notes` for folders, URLs and query keys; singular `note` for
permissions; `NoteDto`, `NoteListQuery`, `NOTE_SORTS` for shared types. Use only `id`, `name`, `createdAt`, search by
name, and sort by name/creation time. Follow steps 1–8, adapting the Projects files explicitly named below.
Skip status/facets, mutations, forms, activity and approval integration for this read-only variant; omit their imports
too. Do not copy the entire Projects folder: its archive flow deliberately depends on approvals.

## 1. Define the shared contract and permission

Start with [packages/shared/src/contracts/projects.ts](../packages/shared/src/contracts/projects.ts):

```ts
export const ProjectListQuery = ListQuery.extend({ sort: sortParam(PROJECT_SORTS), status: filterSelection(z.enum(PROJECT_STATUSES)).optional() });
export type ProjectListQuery = z.infer<typeof ProjectListQuery>;
```

Create your contract alongside it: import `z` from `zod`, `ListQuery` and `sortParam` from `./common`, and your sort
constant from `../paging`. Define a DTO with string fields `id`, `name`, `createdAt`, and its same-name `z.infer` type;
define the list query/type as above without `status`. In [packages/shared/src/paging.ts](../packages/shared/src/paging.ts)
add your sort array, following `PROJECT_SORTS = ["name", "createdAt"] as const`.
Any additional form limits/enums live outside contracts, like
[packages/shared/src/projects.ts](../packages/shared/src/projects.ts); clients import contracts **as types only**.

In [packages/shared/src/permissions.ts](../packages/shared/src/permissions.ts), extend all three pieces:
the `MODULES` key union, its array entry, and the `PermissionName` union. Projects uses:

```ts
{ key: "project", actions: ["view", "create", "edit", "delete"] },
```

Notes needs only `note.view` and `["view"]`. The seed discovers permissions from this catalog. After migrating,
`bun run db:seed` grants new permissions to Superadmin. A fresh demo grants them to Admin, but not Viewer;
existing non-system role grants remain unchanged (grant deliberately through Roles).

## 2. Build the API module and migration

Create your sibling of [apps/api/src/modules/projects/schema.ts](../apps/api/src/modules/projects/schema.ts).
For Notes keep `pgTable`, `uuid`, `text`, `timestamp`: a `notes` table with an app-supplied UUID primary key,
non-null name and non-null timezone-aware `createdAt` defaulting to now. Export it through your module's `index.ts`
so tests/seeds outside the module use its public API. Tables belong to the module; no database access in the web.

Adapt just `projectPage`, `projectById` and DTO mapping from
[apps/api/src/modules/projects/service.ts](../apps/api/src/modules/projects/service.ts).
Import `db` from `../../kernel/db`; import `pageQuery`, `sortSql`, `likeEscape`, `one` from `../../kernel/pagination`.
Use Drizzle `and`, `eq`, `ilike`, `sql`; the list's search predicate is shared by rows and count:

```ts
q.q?.trim() ? ilike(projects.name, `%${likeEscape(q.q.trim())}%`) : undefined,
```

`pageQuery` takes `rows: db.select().from(table).where(where).$dynamic()`,
`count: db.select(one).from(table).where(where).$dynamic()`, `query: q`, and `map: dto`.
Its `orderBy` is ``sortSql(q.sort, { name: sql`lower(${table.name})`, createdAt: table.createdAt }, "name", table.id)``;
the ID breaks ties. Map timestamps with `toISOString()`. The detail selects by `eq(table.id, id)` and returns DTO or null.
For Notes return the page directly: Projects' `withPending` and `pendingApproval` are approval-specific.
Pure business rules, when needed, go in `rules.ts` with tests under `tests/unit/`; don't invent a rule for a read-only list.

Copy the factory/guard shape of [apps/api/src/modules/projects/controller.ts](../apps/api/src/modules/projects/controller.ts):

```ts
export const projectsController = () =>
  new Elysia()
    .use(guard)
    .get("/v1/projects", ({ query }) => projectPage(query), { query: ProjectListQuery, guard: "project.view" })
    .get("/v1/projects/:id", async ({ params }) => {
      const p = await projectById(idParam(params.id, "project"));
      if (!p) throw notFound("project");
      return p;
    }, { guard: "project.view" });
```

Keep named imports: `Elysia`, your contract, `notFound` from `../../kernel/errors`, `idParam` from `../../kernel/parse`,
`guard` from `../auth`, and your service functions. Export the controller from your `index.ts`, then import that public
export in [apps/api/src/modules/index.ts](../apps/api/src/modules/index.ts) and add one `.use(yourController())`.
No new BFF route: the existing catch-all maps `/api/projects` to `/v1/projects` (likewise Notes).

With your own development `DATABASE_URL` configured as in [README Quick start](../README.md#quick-start), run from root:

```sh
(cd apps/api && bun run db:generate -- --name=notes)
bun run db:migrate
bun run db:seed
```

Use your module name instead of `notes`. Commit the generated SQL **and** Drizzle metadata; never edit an applied
migration. Add a few demo rows in [apps/api/src/db/seed/demo.ts](../apps/api/src/db/seed/demo.ts), importing the table
through its module index, using `Bun.randomUUIDv7()`, and guarding insertion with a table count so reseeding is safe.
Place this after the production refusal but before the existing demo-user early return, so an older demo gets the rows.
Run `bun run db:seed:demo` for local UI data. Tests' `resetData()` reseeds too: clear your table before inserting fixtures.
For writes, copy Projects' transaction + `recordActivity(tx, …)` and pure change rules; document new actions in
[packages/shared/src/audit.ts](../packages/shared/src/audit.ts). Approval triggers are a separate extension in AGENTS §12.

## 3. Publish the API and prove its guard

In [apps/web/scripts/emit-api-schemas.ts](../apps/web/scripts/emit-api-schemas.ts), import your contract module,
add it to `named`, and add a composed page. The real Projects DTO is **ProjectDto**, not ProjectRowDto:

```ts
ProjectPage: pageOf(projects.ProjectDto),
```

Add one endpoint-table row per route in [docs/api/README.md](api/README.md), preserving its existing columns and
`/api/` spelling: list GET, permission, list-query schema link, page-schema link; detail GET, permission, no body,
DTO-schema link, `not_found` error. Use `/api/notes/{id}` in this table, **not** the controller's `:id` spelling;
the conformance scanner compares brace parameters. Link the new schemas under `schemas/`, then run `bun run api:schemas`.
If adding mutations, also add each action to `ACTION_SHAPES` in the emitter before regenerating.

Adapt the read cases from
[apps/api/src/modules/projects/tests/integration/projects.test.ts](../apps/api/src/modules/projects/tests/integration/projects.test.ts)
into your module's `tests/integration/`: import `call`, `resetData`, `signIn` from `../../../../../test/helpers/app`;
`beforeEach` resets data, deletes your seeded rows and inserts test rows. Verify list **and detail**: no session 401,
Viewer 403, Admin 200; invalid query 400 before auth; unknown/non-UUID ID 404 after auth; a revoked permission applies
on the next request. Verify page sizes, total, page two, sort ties, and literal `%`/`_` search. Use the shared helper's
internal token; internal-token rejection itself is covered by [apps/api/test/app.test.ts](../apps/api/test/app.test.ts).

## 4. Wire navigation, page permissions and remembered views

Add a NAV item in [apps/web/src/lib/shared/nav.ts](../apps/web/src/lib/shared/nav.ts), using Projects as the model:

```ts
{ href: "/projects", label: "Projects", icon: "projects", shortcut: "", group: "main", perm: "project.view", actions: [{ href: "/projects/new", label: "Create project" }] },
```

Place it in the intended group before Design system/Profile. Use an unused `G` shortcut or `""`.
Reuse a suitable `NavIcon`, or add a union member and map it in
[apps/web/src/components/shell/nav-icon.tsx](../apps/web/src/components/shell/nav-icon.tsx) using the existing icon barrel.
Add its label to [docs/standards/copy-guide.md](standards/copy-guide.md#5-glossary-use-exactly-these-terms).
For read-only Notes omit `actions`: there is no create page. With a create page, declare the navigate-only action here,
add a finer `pagePerm` rule (`/projects/new` → `project.create`, edit → `project.edit`), and use that same guard in the
destination page. `actionsFor` filters by `pagePerm`; never add a palette-only mutation or another permissions map.
List and detail inherit the NAV permission. No module-specific change to `page-guard.ts` is required.

Add your list URL to `VIEW_PAGES` in [apps/web/src/lib/shared/prefs.ts](../apps/web/src/lib/shared/prefs.ts).
Extend [apps/web/src/lib/shared/nav.test.ts](../apps/web/src/lib/shared/nav.test.ts) with allowed/denied list, detail,
breadcrumb and (when present) action cases. Keep the existing denied-actor assertions; don't broaden role expectations.

## 5. Give server and client exactly the same reads

In [apps/web/src/lib/shared/queries.ts](../apps/web/src/lib/shared/queries.ts) add a module key, filter type, table definition
and detail builder following Projects (Notes omits `facets`, `status` and `multiChoice`):

```ts
export const PROJECTS_KEY = ["projects"] as const;
export type ProjectFilters = { q: string; status: string };
export const PROJECTS: TableDef<ProjectFilters> = {
  facets: true,
  key: PROJECTS_KEY[0], path: "/api/projects",
  spec: { sorts: PROJECT_SORTS, defaultSort: "name", search: ["q"], filters: { q: text(200), status: multiChoice() } },
};
export const projectDetail = (id: string) => ({ key: [...PROJECTS_KEY, "detail", id] as const, url: `/api/projects/${encodeURIComponent(id)}` });
```

Import your sorts from shared paging. In [apps/web/src/lib/server/prefetch.tsx](../apps/web/src/lib/server/prefetch.tsx),
import the new table/detail builders and list-query schema, then add analogous entries to `reads`:

```ts
projects: (sp: URLSearchParams) => table(PROJECTS, sp, ProjectListQuery),
project: (id: string): Read => ({ key: projectDetail(id).key, path: projectDetail(id).url }),
```

The list key is `["projects", url]`, with `url` built by `tableRequest`; both prefetch and `useTableQuery(PROJECTS)` use it.
The detail key is `["projects", "detail", id]`. Copy the detail hook from
[apps/web/src/features/projects/use-projects.ts](../apps/web/src/features/projects/use-projects.ts): `useQuery` takes the
builder's `key`/`url`, `api<Dto>(url)`, and `retry: retryUnlessNotFound`. Remove Projects' status/legend helpers for Notes.
Extend [apps/web/src/lib/server/prefetch.test.ts](../apps/web/src/lib/server/prefetch.test.ts) to compare the new list read
with `tableRequest` for default, search, page and sort, and the detail read with its builder.
Set `facets: true` only after implementing/documenting a facets endpoint; Projects' exception is explicitly listed in
[apps/api/test/architecture/conformance.test.ts](../apps/api/test/architecture/conformance.test.ts), not automatic.

## 6. Compose the list and its states

Adapt [apps/web/src/features/projects/projects-page.tsx](../apps/web/src/features/projects/projects-page.tsx) in your own
feature folder. Keep `"use client"`, `PageHeader`, `useTableQuery`, `FilterSurface`, `FilterLayout`, `Panel`, `Toolbar`,
`SavedViewsMenu`, `ColumnsMenu` and server `DataTable`. Remove create/delete dialogs, status fields/legend and row actions
for read-only Notes; keep the name link to detail. Search alone still uses `filters={() => null}` and `fields`/`defaults`
containing `q`. Use `FILTER_DEFAULTS = { q: "" }`, fields `[{ key: "q", label: "Search" }]`, and `filtered = f.q !== ""`.
The real record search belongs in the descriptor, never a second Input inside `filters`:

```tsx
<FilterLayout<ProjectFilters> search={{ key: "q", label: "Search projects", placeholder: "Project name" }} busy={t.paging.busy} values={{ q: f.q, status: f.status }} defaults={FILTER_DEFAULTS} fields={FILTER_FIELDS}
  onApply={(values, options) => set(values, options)} filters={(draft, patch) => <>
    <FilterChecks label="Status" value={draft.status} options={withCounts(STATUSES, t.facets?.status)} onChange={status => patch({ status })} />
  </>}>
```

Render its `summary` inside Panel, then DataTable. Wire `rows`, `rowKey`, `loading`, `sort`, `onSortChange`, `paging`
from `t`; pass `hidden={t.hidden}` to both DataTable and ColumnsMenu, and `onChange={t.setHidden}` to the latter.
Use one `Column<Dto>` with `mobile: "title"` for name; dates use `meta` (the default), optional low-priority data `hidden`,
and an avatar/checkbox can use `lead`. Projects explicitly hides updatedAt on phones. Keep the phone Sort by control.
Use the same plain Link and focus classes as Projects' name cell; label Notes' search “Search notes”.
Keep Projects' JSX escaping in notice text (`Couldn&apos;t`); quoted JavaScript strings use ordinary apostrophes.

| State | Wire in the feature screen |
| --- | --- |
| Initial loading | `loading={t.loading}`; route loading uses RouteSkeleton in step 7. |
| No records | DataTable `empty`: “No notes yet”, explain when notes appear (seed/import for read-only Notes). |
| Empty search/filter | Different `empty` when `filtered`; “No notes match”, suggest changing/clearing filters; render summary chips. |
| Error, no rows | `error={t.loadError ? { title: "Couldn't load notes", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null}`. |
| Refetch error with rows | Keep data and a live Notice from `t.staleError`; keep `viewNotRemembered` notice too. |
| Permission denied | API guard returns 403; page guard returns generic not-found without a title/breadcrumb leak; a later client 403 uses the recoverable error state. |

Projects has no bulk endpoint and **no selection**: Notes should also omit checkbox/selection props.
If adding bulk operations later, follow [apps/web/src/features/users/users-page.tsx](../apps/web/src/features/users/users-page.tsx),
not a local Set of IDs: `useTableSelection({ ...t.selectionContext, keys: t.rows.map(u => u.id) })` and
`selection={canAct ? selection : undefined}` plus `rowLabel` on DataTable. The context binds account, permissions,
API path and filters; pending/placeholder rows cannot be selected, page changes reset selection, settled keys prune it.
`scope.kind` distinguishes page IDs from all matching filters; show its count/scope and confirm it. Use Toolbar's
`bulk` slot at the same height, clear stale confirmations on revision/pending change, and call `isCurrent(revision)`
after any deferred-dialog await. Reauthorize on submission in the API; see the [selection hook](../packages/ui/src/ds/use-table-selection.ts).

## 7. Add thin routes, loading and detail

Copy [apps/web/src/app/(main)/projects/page.tsx](../apps/web/src/app/(main)/projects/page.tsx) to your route, renaming
its screen/read/permission/title. Its sequence is:

```tsx
export const generateMetadata = (): Promise<Metadata> => guardedTitle("Projects");
export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePagePermission("project.view");
  return <Prefetch reads={[reads.projects(toSearch(await searchParams))]}><ProjectsPage /></Prefetch>;
}
```

Copy [apps/web/src/app/(main)/projects/loading.tsx](../apps/web/src/app/(main)/projects/loading.tsx), adapting the table
shape/row height to your columns. Copy the detail route
[apps/web/src/app/(main)/projects/[id]/page.tsx](../apps/web/src/app/(main)/projects/[id]/page.tsx): await `params`, guard,
prefetch `reads.project(id)`, render the feature detail. Keep a `guardedTitle` there too.
Adapt [apps/web/src/features/projects/project-detail.tsx](../apps/web/src/features/projects/project-detail.tsx),
[apps/web/src/features/projects/shapes.ts](../apps/web/src/features/projects/shapes.ts) and
[apps/web/src/app/(main)/projects/[id]/loading.tsx](../apps/web/src/app/(main)/projects/[id]/loading.tsx).
For Notes retain only the read hook, LoadingShape/useDelayedFlag, DetailNotFound, Failure with retry, stale Notice,
PageHeader and a Panel with name/created date; remove mutation state, status, approvals and history actions.
The feature supplies PageHeader's real `h1`, including errors; shared loading/not-found components own their states.
Shell navigation already marks accepted navigation for arrival focus: do not add a competing focus effect.
Keep visible labels in accessible names, no `aria-hidden` around content, and test arrival on the heading rather than body.

## 8. Run the gates; diagnose omissions

Run from root: `bun run check`. It includes these guards (paths and the omitted step they diagnose):

| Test file | Failure → fix the omitted step |
| --- | --- |
| [API boundaries](../apps/api/test/architecture/boundaries.test.ts) | Deep sibling import, table outside schema, tests beside source, raw SQL or eager circular export → step 2's module/public-index shape. |
| [API conformance](../apps/api/test/architecture/conformance.test.ts) | (a) route/README mismatch or scan/registry mismatch → steps 2–3 registration/table; (b) missing guard or lifecycle shortcut → step 2; (c) unaudited write → transaction/activity; (d) unpaged GET → pageQuery; (e) body after read/404 → mutation parse order; (f) query without schema → step 1/2. Never add an exception to silence these. |
| [Schema drift](../apps/api/test/db/schema-drift.test.ts) | Schema differs from migrations → step 2 generation and metadata. |
| [API contract](../apps/web/src/test/api-contract.test.ts) | Missing/stale JSON schema or action shape → step 3 emitter + regeneration. |
| [Web architecture](../apps/web/src/test/architecture.test.ts) | Page guard differs from pagePerm, unknown/misguarded action → steps 4/7; list missing VIEW_PAGES, SavedViewsMenu or ColumnsMenu/hidden → steps 4/6; cross-feature/server/client-zod import or extra route.ts → steps 1/2/5. |
| [Navigation](../apps/web/src/lib/shared/nav.test.ts) | Duplicate shortcut, wrong item order/visibility, action outside its parent → step 4. Add your own allowed/denied cases to detect a wholly missing NAV entry. |
| [Page guard](../apps/web/src/lib/server/page-guard.test.ts) | Session/permission handling or guarded title leaks → step 7; these test the shared helper, architecture proves your page calls it. |
| [Query keys](../apps/web/src/lib/shared/queries.test.ts) / [prefetch](../apps/web/src/lib/server/prefetch.test.ts) | Key prefix not an API folder or server/client URL/key mismatch → step 5. Extend parity cases; the shared helper tests alone cannot detect a missing prefetch. |
| [Page anatomy](../apps/web/src/test/page-anatomy.test.ts) | No PageHeader (or FormFooter for new/edit) → steps 6–7. |

Add your module's permissions/flow cases to [permissions.spec.ts](../apps/web/tests/e2e/permissions.spec.ts), its list/detail
to [responsive-data.spec.ts](../apps/web/tests/e2e/responsive-data.spec.ts) and [a11y.spec.ts](../apps/web/tests/e2e/a11y.spec.ts),
detail to [responsive.spec.ts](../apps/web/tests/e2e/responsive.spec.ts), and `{ path, filled }` (seeded list text) to `PAGES` in
[no-flicker.spec.ts](../apps/web/tests/e2e/no-flicker.spec.ts). Extend `demoIds` in
[helpers.ts](../apps/web/tests/e2e/helpers.ts) to resolve detail IDs through your API; keep names deterministic.
Add keyboard arrival/action cases to [palette-keyboard.spec.ts](../apps/web/tests/e2e/palette-keyboard.spec.ts).
Follow its waits: after `signIn` wait for the destination URL; after palette Enter wait for the URL and dialog removal
before testing heading focus/visibility (the closing overlay may still cover it).
The project `testMatch` in [apps/web/playwright.config.ts](../apps/web/playwright.config.ts) limits tablet/phone specs:
put new cross-width cases in those matched files, or explicitly extend that matcher for a new spec.

```sh
bun run check
bun run e2e
NEXT_DIST_DIR=.next-e2e bun run budget
```

Use your own database and free `E2E_PORT`/`E2E_API_PORT` when sharing a machine; `E2E_DATABASE_URL` must end in `_e2e`.
E2E builds into `.next-e2e`; no separate build is needed. The budget is 300 KiB gzipped first-load JS per reported route,
excluding deferred chunks; measure deferred transfers separately for interaction cost. See [commands](../AGENTS.md#2-commands)
and [definition of done](../AGENTS.md#11-tests-and-definition-of-done). Discard the rehearsal module after recording results.
