# Space access, shared editors, reports and API mapping

Date: 2026-12-11
Status: Approved by the owner (“setuju”, 2026-12-11); implementation planning in progress.
Owner: Project owner. Author: Core / integrator.

## Intent and authorization

The owner asked to adopt useful space-management, report-generator and OpenAPI-mapping capabilities from the sibling `recon-system` checkout, and then said “oke gas, pake superpowers ya”. The preceding review recommended generic foundations with module-provided data, in this order: space permissions, shared editing components, reporting, API mapping. After reading the design handoff, the owner answered “setuju” on 2026-12-11. The detailed proposals below, including the builder-review resolutions, are now approved design requirements.

The result should let a starterkit application define its own space roles, build reports visually, and connect its own records to connector requests. A user should not need to edit JSON to accomplish the normal workflows. JSON remains a supplementary, syntax-highlighted diagnostic view.

This is four independently testable deliveries. Each gets its own implementation plan and verification; accepting this program does not make partial delivery “complete”.

## Existing implementation and source evidence

- Starterkit baseline: commit `4a180aa`, plus the existing uncommitted notification, badge, toast, filter and shell improvements. Preserve those changes and their design-system behavior.
- Reference checkout: `../RECON-ENIGNE/Project-Starterkit-recon-phase1`, inspected at `347b626f`. It is a read-only reference, not a branch to merge wholesale.
- Starterkit already has spaces, RLS, four fixed space roles, global RBAC, versioned workflows/connectors, approval requests, audit snapshots, pg-boss jobs and realtime notifications.
- Reference `docs/decisions.md` DEC-071 defines central role definitions with assignment per space. Relevant code: `modules/spaces`, `modules/rbac`, `shared/spaces.ts` and `shared/permissions.ts`.
- Reference `features/reports/{designer-page,report-canvas,inspector-pane,saver,spec-model}.tsx/.ts` implements report editing; `modules/reports` implements rendering and jobs.
- Reference `components/field-map`, `packages/ui/src/flow`, `features/recon/{action-screen,field-map,mapper}` implement visual mapping. The reference's generic connector editor is largely already present here.
- Review findings to address: reference workflow role choices are still fixed; mapping deletes have no undo; in-browser serialized saves do not by themselves protect against a second tab; preview is a bounded sample, not the full dataset.

## Approaches

1. Merge the reference features directly. This carries unrelated schemas, domain names, permissions and deployment assumptions into the starterkit and would conflict with its current shared UI. Rejected as incompatible with the requested generic starterkit.
2. Extract reusable mechanisms, then supply data and authorization through module registrations. This is the recommended direction accepted in the conversation. It preserves the useful UI while keeping business data in its owning module. It requires deliberate contracts and migration tests.
3. Rebuild only the screens as examples. Cheaper initially but does not deliver working reports or mapping and was not the functionality the owner approved.

Use approach 2 with existing Next.js/Bun/Elysia/Drizzle/PostgreSQL architecture. Keep the repository's pinned versions and package manager. Exact additional dependency versions belong in each implementation plan after checking the existing lockfiles and compatibility; do not install anything in this design stage.

## Constraints and non-goals

- Follow AGENTS.md, current design-system/UI/copy standards and architecture tests. English product copy; token-based colors, spacing and motion; existing badges, notices, toasts, filters, tables and shell.
- The API owns authorization and persistence. Browser requests use same-origin BFF routes, CSRF, existing body limits and the documented route-check order. No new bespoke Next API route.
- All new space-owned tables use forced RLS and `withSpace`; global administration does not automatically expose a space's data. No client-supplied SQL, table names or arbitrary JavaScript execution.
- Pure contracts/helpers live in `packages/shared`; visual primitives live in `packages/ui`; web features do not import sibling features; API modules expose integrations through their `index.ts`.
- Keep existing global projects and existing workflow/connector behavior. Do not silently move global records into spaces.
- Do not port banking-specific profiles, accounts, reconciliation datasets, posting decisions, sign-off rules or source-specific naming. Do not overwrite the current UI with the reference's older components.
- Preserve existing records, memberships, workflow snapshots, role edits and notification history. No database reset or migration that re-seeds over user edits.
- Scheduled reporting, arbitrary external SQL/database lookup designers and a general-purpose ETL orchestrator are separate extensions. This delivery includes explicit report generation, controlled lookup tables in mapping and optional SFTP delivery configuration; no automatic production API calls or deliveries are enabled by migration.

## Delivery A — Dynamic space roles

### User experience

The Roles page defines a role's permissions once. Permissions are grouped by module and clearly labelled “In the app” or “In a space”. The Members page assigns those roles within the selected space and links authorized administrators to Roles; remove the fixed, read-only role matrix there. Searchable role choices show what each role allows. One user can hold different roles in different spaces.

Keep the current space switcher, remembered navigation and rename/archive flows. On creation, atomically assign the active creator the dedicated space-manager role and explain this in the create dialog. Existing empty spaces remain valid provisioning states; their first member must be an active manager, assigned by a global space administrator. A global administrator with the required delegation authority can repair an existing managerless space; normal membership edits cannot make the condition worse. Show actual role names, not hard-coded labels. Role detail shows global-user usage and space membership usage separately. Before saving a permission change, show affected space counts and the effective added/removed permissions; the server rechecks the impact when saving.

### Authorization and data

- Add immutable unique `roles.key`. Existing global roles receive their UUID as key. Existing space tokens `space_admin`, `maker`, `checker`, `viewer` become keys of dedicated role rows, preserving membership and `space:<key>` references. Give these separate display names such as “Space maker”; do not merge them into a customized global role with a similar name. Resolve display-name collisions without changing the existing role.
- Replace `space_members.role`'s fixed-value constraint with a foreign key to `roles.key`, restricting deletion. Role renaming never changes its key. Superadmin remains locked and is not assignable as a space role.
- Permission catalog metadata declares scope. Global sessions obtain app permissions through `user_roles`; space actions obtain space permissions through memberships in that specific space. A role may contain both, but each assignment activates only its corresponding scope. Do not union permissions from other spaces.
- Add `member.manage` as the space-management permission. Keep `space.view` and `space.manage` as global management capabilities with their current metadata-access meaning; they do not grant report rows or mapping samples.
- Space DTOs return role keys, names and effective `can` permissions; API guards and UI use the same permission vocabulary. Read membership and grants on each request, and again under the relevant transaction locks before a mutation.
- A space member with `member.manage` may grant or remove only space capabilities they themselves hold in that space. For a global `space.manage` holder, the grantable set is the space permissions explicitly carried by their globally assigned roles (administrative delegation authority only). If the actor is also a local member-manager, union these two authorized delegation sets for that space. Superadmin can delegate every catalog permission. Compare both the gained and lost role permissions under the transaction lock; never rely on a filtered UI picker.
- Role identity can confer approval eligibility even with no permissions. In addition to the capability check, a local member-manager may add/remove only role keys they currently hold in that space. A global `space.manage` holder may assign any unlocked role whose scoped capabilities fit their delegation set. Local managers cannot promote themselves to a different role by editing membership. Global administrators may assign themselves within this explicit authority, but never approve their own requests; log every assignment. This restriction applies to all role keys so later workflow edits cannot turn a previously harmless delegation into a loophole.
- Changing a role's definition requires the existing global RBAC permission. The actor's globally assigned roles define the permission set they may add/remove, including scoped capabilities as delegation authority; memberships in any space do not enlarge it. Scoped capabilities on a global assignment never grant data access or space action rights. Session API/UI should distinguish action permissions from delegation authority explicitly.
- Prevent removal of the last active member holding `member.manage`, including through role-permission edits, user deletion/deactivation, bulk actions and concurrent requests. One shared transaction lock/order must cover all these paths. Existing spaces that are already invalid are reported; do not invent a new member silently.
- Prevent deleting a role used by members or referenced by active workflows. Keep historical labels in audit snapshots even after a role becomes deletable.

### Workflow integration and migration

The workflow editor loads dynamic space-role options. Increase validation capacity for `space:` plus UUID keys; current workflow tokens have a 40-character limit. Existing `space:checker` and other built-in tokens continue to resolve. Existing unprefixed global role selectors retain their meaning. For space requests, only current active members of that space are eligible; a space-role selector matches nobody in a global request. Preserve maker/checker separation, existing overrides and live eligibility behavior.

Migration inserts new role rows and permissions once, backfills keys, validates all references, then adds constraints. It preserves existing global grants and stored workflow snapshots. To retain existing membership-administration ability, the one-time migration adds the new `member.manage` delegation capability to global roles already holding `space.manage`; it grants no new report or mapping capabilities. The dedicated `space_admin` role receives `member.manage`; the other legacy space roles initially have no new action permissions beyond their existing membership/selector meaning. Later seeds never restore removed grants. Test an upgrade of a populated pre-change database and a fresh installation. A migration that finds an unresolvable reference fails with a repairable diagnostic rather than dropping membership.

Audit membership and role changes in the same transaction. Reuse notification registrations and eligibility checks so newly eligible approvers see the appropriate request and its notification, and removed access hides protected details.

## Delivery B — Shared editing components

Extract small reusable primitives from the reference, adapting them to the current DS before feature pages consume them:

- A three-pane editor layout: searchable field catalog, canvas/preview, selection inspector. Below desktop, Data and Settings open through existing accessible overlays; the page itself never overflows horizontally.
- A visual mapping canvas with source/target tables, labelled connectors, zoom/reset and selected-field inspection. Provide an equivalent list/form path for keyboard and touch. Graph primitives have no feature/API dependencies.
- A column-format editor, reorder controls and drop indicators. Keyboard moves and explicit buttons must cover every drag operation.
- A pure bounded history helper with grouped typing, undo and redo; used by both report and mapping editors. Removing mappings is recoverable.
- A serialized autosave controller: retain only the latest queued edit, expose pending/failed state, flush before preview execution/publication, never claim saved until acknowledged. A failed save leaves the draft visible and retryable.
- Server revision checks complement autosave. Draft writes include the last acknowledged revision; atomic compare-and-increment returns 409 on conflict. Preserve the local draft and offer reload/copy rather than overwriting the other editor. Do not automatically merge conflicting structured designs.

History, save state, inspector and graph components have examples on the existing DS pages. Keep heavy canvas/drag dependencies out of the shell and list-page initial bundles. Use the current motion layer and reduced-motion rules; canvas panning is direct manipulation, not an animated layout on every refetch.

## Delivery C — Report generator

### Scope and registration

Add `reports` API/web modules and typed shared report contracts. Templates, immutable published versions, generation jobs and generated-file metadata are space-owned. Routes live below `/spaces/:spaceId/reports` in the web and the corresponding API prefix.

Modules register report dataset providers in the module composition root. A provider supplies a stable key, version, label, typed field catalog (including sensitivity), available filters/sorts, authorization and a bounded cursor reader. It reads through its own module API, inside the caller's authorized space. The report engine does not inspect arbitrary database tables or import another module's internals.

The first functional dataset is `spaces.members`: display name, username, role names and active status, with a deterministic user-ID tie-breaker. It needs actual membership plus the dataset's access rule. This yields a useful space roster without adding a fake business module or moving global projects. Seed only a demo report in the demo/local seed; production data is untouched.

### Designer

Support the reference's field selection, drag/reorder/replace, fixed text and row-number columns, safe formulas, formatting, alignment, widths, filters, up to three group levels, subtotals/totals, title/header/footer, file-name tokens and CSV/XLSX/TXT/PDF output. Layout options vary by format and explain when a setting applies only to one format. TXT supports fixed widths and an optional separator. CSV cells are neutralized using the existing injection protections.

Formulas use a restricted expression evaluator with documented functions, bounded work and field references; never `eval`, `Function`, arbitrary JS or SQL. Field permissions and sensitivity propagate through derived values, filters, grouping and lookup output; formatting must not expose an unmasked secret.

Proposed limits: 100 output columns, three grouping levels, 64 KB request body including the spec, 5 displayed preview rows from at most 200 scanned records, and 5,000 detail rows for PDF. Exceeding a bound returns an actionable message, never silently truncates a generated report. Other file formats stream in bounded pages subject to an explicit job row/byte/runtime budget to be fixed in the report implementation plan.

Preview is clearly labelled as a sample. Sample totals are labelled as such, never represented as whole-dataset totals. Preview and file generation share formatting/rendering rules and deterministic test fixtures. Debounce previews, cancel obsolete requests where possible and ignore stale responses.

### Lifecycle, jobs and access

- Use explicit scoped permissions for report view, edit, generate, download and full-data download. Newly added permissions are not granted to every existing role by seed; demo roles and Superadmin are handled explicitly.
- Follow the reference's report-specific activation behavior: an editor validates and activates a draft; the previously active version retires. An active version is immutable and editing starts a new draft. No independent approval is required for report designs, including in a one-person space. Existing workflow/connector maker-checker behavior remains unchanged. Mapping publication has its own review policy below.
- Generation captures the published spec/version, dataset version, parameters, requester and masking mode. Dataset providers define a stable read boundary or explicitly describe live-read consistency; a template snapshot is not a snapshot of source data.
- pg-boss jobs create files outside request time. Store queued/running/ready/failed/expired state, row count, size, checksum and sanitized error. Reserve a job/file ID atomically; retrying a delivered job does not create another logical file.
- Use server-generated paths under a configured persistent report root shared by API/worker; write a partial file and atomically publish it only when complete. Add volume/config/health documentation. Never accept an arbitrary file path from the browser. Expire files after 7 days by default, recorded per file; samples expire after 24 hours.
- Files and samples are private to their requester in this delivery; shared template visibility does not share a generated artifact. List/download/send requires requester ownership, current active membership, report permission and the provider's current artifact-authorization check, including any full-data grant. Superadmin retains its explicit all-access exception. The provider records an opaque authorization context and policy version in file metadata, enough to deny a now-incompatible artifact; unknown/changed policy fails closed. Team sharing is a separate extension. Recheck access at generation and download; a revoked user cannot retrieve an old full-data file. A generic “report ready” notification must not disclose protected row values. Completion/failure uses the existing notification hub and realtime delivery.
- Protect all routes/downloads with RLS, guards, BFF and export controls. Reuse audit snapshots for template/version actions, generation requests and downloads.

### Delivery extension included after generation

Provide manual SFTP delivery to an administrator-configured, allowlisted destination with encrypted credentials, host-key verification, an explicit send action and attempt history. A user with a separate delivery permission may send only a ready file they could download. Retry only where remote outcome is known or deduplication is available; ambiguous outcomes require reconciliation before another send. Surface queued/sending/sent/failed/unknown states. No destination or automatic sending is enabled by default. FTP, arbitrary database lookups and scheduling remain separately scoped extensions.

## Delivery D — OpenAPI field mapping

Add a `mappings` API/web module for space-owned mapping definitions and versions, using the existing global connector catalog through `integrations/index.ts`. Do not duplicate connector secrets, authentication, egress checks, transport or call logging.

Modules register source providers that return a typed field catalog and an authorized sample for a specific subject. Start with a `spaces.member` source so the mapping editor is functional; demonstrations use the existing local/mock connector behavior and never call a real external service implicitly. The registration is distinct from a report cursor, but both reuse the pure field metadata shape where it fits.

The mapping selects a connector operation and records the published connector version/schema fingerprint. An integration administrator explicitly allows a connector operation for use in a space; membership or `mapping.edit` alone does not expose arbitrary global connectors or credentials. Store those bindings under integrations ownership with scoped access. The mapper receives only operation metadata and already-declared fixed/auto field markers, never secrets.

Support source fields, constants, templates combining fields, ordered transforms and bounded named key/value lookup tables with optional fallback. Retain the reference's money precision using exact decimal/minor-unit operations where the source declares currency metadata. Account-specific sources are a module extension, not a core type. Null/missing values, required fields, types, maximum lengths and nested object paths are validated before execution. Prototype keys and unsupported array mapping are refused with a clear explanation rather than guessed.

Both map and list views edit the same spec/history. Show unmapped required fields, broken references and sample transformed values beside their targets. Keep fixed/automatic fields non-editable. Changing an operation presents mappings that will be invalidated and allows undo; do not silently discard the user's configuration.

Preview builds and validates a payload locally on the API without external side effects. Display a readable field/value comparison plus syntax-highlighted, redacted JSON. “Send test request” is a separate explicit action, uses only an authorized non-production environment and explains the destination. Production execution is exposed through the owning module's authorized business action, never triggered by saving, previewing or publishing a mapping.

Use the shared draft revision protection. Mapping definitions follow draft → in review → published → retired, with scoped view/edit/publish/test permissions, independent publication review, and administrator-controlled connector bindings. Preserve the established explicit Superadmin override policy rather than adding a hidden bypass. A changed connector schema makes an incompatible mapping blocked until reviewed; never silently substitute a different live operation. Integrations must validate the expected connector version at the actual call boundary to close the check/call race.

Audit mapping lifecycle, binding changes and execution metadata. Extend existing call metadata/log rows with nullable originating space ID and mapping/version references. Legacy global calls keep existing rules; a scoped call additionally requires access to its originating space and mapping. Global `integration.view` or `integration.debug` alone must not expose a scoped call, its existence, counts, exports or payloads. Full payload evidence also requires the existing debug permission. Apply the same rule to each call-log read path and forced RLS for mixed global/space storage, with an explicit architecture-test allowance. Use the notification hub for review/completion where applicable. Do not store secrets or unrestricted payloads in audit before/after objects.

V1's usable flow is a real authorized member-source mapping, payload preview, publication and an explicit non-production test request, backed by the existing transport. Also deliver a typed execution API for an owning module to call after its business guard, tested with a fixture module. This is not a new production business action for members: no external synchronization occurs on adding/changing a member, and no generic production “send” button is introduced. A downstream module integrates the execution API for its own explicitly authorized action.

## Verification and delivery gates

Each delivery's plan names exact contracts, migrations, routes, permission presets, dependencies and tests before implementation. Logic/contracts/guards start with failing tests. Required acceptance coverage:

1. Space roles: fresh/upgrade migration; same user different roles across two spaces; no app/space permission leakage; custom role rename; last-manager protection through every mutation and concurrency; no privilege escalation; custom workflow role eligibility; existing requests and notifications continue working.
2. Shared editor: keyboard/touch parity; undo/redo; grouped typing; failed/out-of-order saves; two-tab conflict; stale previews; focus return; light/dark/reduced motion; no horizontal page scroll at 360/390/834/1440 px.
3. Reports: the roster report generates and downloads in all four formats; preview/output formatting parity; masking through formulas/groups; bounds explained; CSV injection; RLS/IDOR/revocation; duplicate job and crash recovery; no partial downloads; retention; explicit SFTP sends with safe ambiguous-outcome handling.
4. Mapping: required/type/length validation; transforms and lookup fallback; multi-field templates; fixed/auto targets; missing/renamed fields; connector-version drift; preview has zero external calls; unauthorized binding/test/execute denied; external calls use existing transport logging and egress controls.
5. Every new page follows the DS, list conventions and five states, passes related E2E/accessibility checks and stays within the 300 KiB first-load JS budget. Extend DS examples before feature consumption.

Run related tests while developing, full `bun run check` before every commit and final verification, production build, related desktop/tablet/mobile E2E and bundle budget. Maintain `docs/api`, generated schemas, architecture, design, backlog and QA evidence. Local deployment is the existing OrbStack stack on port 3000 after verification; never reset its database to demonstrate an upgrade.

## Work organization and open implementation choices

Create four plans, A → B → C → D, under `docs/superpowers/plans`. Each plan produces usable software and includes its own migration/compatibility gate. B can be reviewed through DS examples before C or D is complete. Avoid concurrent edits to shared permission/contracts until A is stable.

Builder-owned choices: exact internal helper names, component splits, specific bounded parser/renderer library versions, query indexes, sample fixture names and file-storage implementation details within the contracts above. The report job budgets and dataset read-consistency contract must be explicit in C's plan, not guessed during execution. No implementation may label a dataset snapshot or an exactly-once remote delivery without evidence supporting that guarantee.

## Builder review disposition

A fresh builder reviewer identified six consequential questions. The author resolved them as explicit proposals in this revision: role-key delegation authority in addition to permission authority; report activation without independent review (matching the reference); creator-as-first-manager with explicit legacy recovery; space-protected call evidence; requester-private generated files; and a usable mapping test flow plus reusable execution API without inventing a production business action. The owner subsequently approved these choices through “setuju” on 2026-12-11.

Owner approval received for this design, including those six choices, the functional space-roster dataset/source, bounded preview, mapping publication review and opt-in SFTP delivery. This document does not claim deployed functionality or passing implementation tests. Implementation plans are linked from [the delivery index](../plans/2026-12-11-shared-builders.md).
