# 05 — Final blueprint (joint; written by Claude, reviewed by Codex in step C, revised in step D)

Baseline commit: `b940052789792a3dbae56af41beb4d127f825a0f`, branch `FarhanRiuzaki/major`, audited 2026-11-28.

Inputs:
- [01 Claude review](01-claude-independent-review.md)
- [02 Codex review](02-codex-independent-review.md)
- [03 Claude cross-review](03-cross-review-claude.md)
- [03 Codex cross-review](03-cross-review-codex.md)
- the debate files in [debate/](debate/): r3c1, r3c2, r4 and r5a from each agent

Decision detail lives in [04-decision-log.md](04-decision-log.md), written by Codex. D-numbers below are the shared IDs.

**Label conventions:**
- **Measured:** observed in a browser or by a command; the evidence file is named.
- **Source:** read in code.
- **Target:** a goal, not a result.
- **UNVERIFIED:** the stated claim has not been verified, including when checks covered only a subset.

## 1. Executive summary

**Today.** The kit is a domain-agnostic Next.js 16 + Bun/Elysia + PostgreSQL starter. Its security and workflow depth is real and tested:
- BFF with CSRF;
- RBAC with actor rank;
- spaces with row-level security;
- maker-checker approvals;
- append-only audit;
- connectors with SSRF pinning.

Supporting evidence:
- AGENTS.md §3 and §12;
- 68 API test files, 77 web test files, 29 Playwright specs (01 §3);
- axe: 0 violations in 16 page/theme runs (Measured, `evidence/claude/axe-and-metrics.txt`);
- every reported route under the 300 KiB gzipped first-load JS budget, excluding deferred chunks (Measured, `evidence/claude/bundle-budget.txt`; the script prints "kB" but divides by 1024, `apps/web/scripts/bundle-budget.mjs:60`).

**Its gaps are in daily operation, not foundations:**
- A row selected while a filter change is loading stays selected after the new results arrive, where it is no longer visible (Measured by both agents: 02 §2, `evidence/claude/round2/r2-log.txt`).
- Keyboard focus is lost after palette navigation (both).
- List search is hidden in a side rail.
- An approver gets no signal, and a fresh seed shows no approval example.
- Approval decisions on screens under 1280 px put the action before the facts (Source).
- Surfaces nest a card inside a tray.
- 52 px rows show 12 records at 1440×900 (Measured).

Both agents score the baseline about 6.5/10 (Claude 6.50, Codex 6.65; §14). No criterion differs by 1.5 or more.

**Proposed** (all agreed; 04-decision-log.md D1–D15):
- Wave 1 fixes safety and findability first: safe bulk transitions, keyboard arrival, visible list search with scope labels, phone toolbar compaction, a seeded approvals loop with a truthful queue, and an informed decision page.
- Wave 2 improves detail hierarchy, then regroups navigation, flattens surfaces on selected screens, fixes type and density through one human-tested comparison (E2), gates the design-system showcase and completes manual device and AT checks.
- Optional pilots (palette record search E1, approvals preview E3) follow only if their own experiments pass. Notifications and recents are conditional backlog that needs a separately demonstrated requirement.

No prototype was built. No visual direction was compared in rendered form.

**Decided by the gate owner (Major), per [06-gate-decisions.md](06-gate-decisions.md) (§18):**
- **D16 → O1:** English at launch; no W1-0; localization stays an Optional Module.
- **D17 → O2:** scripted proxies; W2-5 (E2) removed from the authorized scope; wave 3 not authorized; human benefits UNVERIFIED.
- **O4:** W2-3 is built but not merged before a rendered comparison with W2-1 on the same screens.
- **O5:** W1-7 owner is Claude, reviewer Codex.

- **Optional:** a two-direction visual prototype was offered (§18); the gate owner commissioned none (06 O4).

With D16 and D17 decided, wave 1 and wave 2 except W2-5 are authorized (06 gate 5).

## 2. Existing product assessment (strongest evidence only)

| Class | Finding | Evidence |
|---|---|---|
| KEEP | Security, access and audit core; BFF/API split with shared zod contracts | AGENTS §3, §12; 02 §2 (BFF row); tests counted in 01 §3 |
| KEEP | Server-side list pattern: URL state, saved views (with exact-match exit), column chooser, facet counts | `desktop-light-users.png`, `interact-users-filters-open.png`; `SavedViewsMenuImpl` (03-codex §2) |
| KEEP | Audit activity and sign-in CSV export, capped at 10,000 rows | `packages/shared/src/audit.ts:22` (`CSV_MAX_ROWS`); `desktop-light-activity.png` footer |
| KEEP | Forms: linked error summary, inline errors, focus on first invalid field; impact-stating confirms; rank-blocked edit shows its reason | `interact-user-new-errors.png`, `interact-user-deactivate-confirm.png`, `evidence/codex/rank-blocked-form-desktop-light.png` |
| KEEP | Maker-checker works end to end once configured (archive request → Waiting for me → decision → archived) | `evidence/codex/approval-{inbox,decision,approved}-desktop-light.png` (02 §2) |
| KEEP | Light/dark complete on the sampled pages; three viewports. A simplified 2.5.8 spacing check passed for the 34 sub-24 px targets on `/users`; general 2.5.8 conformity UNVERIFIED | 01 §2; `axe-and-metrics.txt`; `round2/r2-log.txt` D |
| REDESIGN | While a filter change was loading, the retained active row was still visible, could be ticked, and Deactivate opened its confirmation. After the results settled, the row was hidden and the list still said "1 selected" with 0 visible checked rows. No mutation was sent. | `round2/bulk-race-dialog-while-busy.png`, `round2/bulk-race-after-settle.png`; `evidence/codex/busy-selection-after-results-desktop-light.png` |
| REFINE | Focus lands on `body` after ⌘K navigation; 22–23 Tabs to Filters | 02 §2; `round2/r2-log.txt` B |
| REFINE | List search only inside a collapsed vertical Filters rail; the visible box searches pages; bulk bar shifts the table 48 px; row actions hidden at rest (wrapper opacity 0) | `interact-users-filters-open.png`, `interact-users-bulk.png`, `round2/users-row-actions-at-rest.png`; 03-codex §2 (thead 228→276 px) |
| REFINE | Approval queue: capped empty result renders `0+` and "Nothing waits for your decision" | Source `approvals-page.tsx:61`, `table-state.ts:177`, `approvals/service.ts:47-49` (r4-codex 1, r5a-claude 1) |
| REFINE | Request page below 1280 px puts "Your decision" and the chain before requester and rule inputs | Source `request-page.tsx:75` (`xl` grid); r4-codex 2 |
| REFINE | Density: 52 px identity rows, 12 full rows at 1440×900; Compact renders 49 px, not its 44 px token (cell padding floor); phone shows 2 full records (card top y = 501, Codex; inner link y = 512, Claude) | `axe-and-metrics.txt`; 03-codex §2; `ui/table.tsx:98`; debate/r3c1-claude F7 |
| REDESIGN | Surface nesting: a card inside a tray, up to 4 levels on `/ds`; User detail ≈ 1,950 px, with three of its seven sections empty at full height | `desktop-light-ds.png`, `desktop-light-user-detail.png`; 03-codex §2 (1,947 px) |
| ADD | Seeded approval example; approval attention on home | psql counts 0 workflows/requests after seed (01 §1); 02 §2 |
| REMOVE (from shipped nav) | Design-system showcase (8 pages incl. vendored affectUI) listed for every signed-in role | `nav.ts:41`; `interact-viewer-dashboard.png`; 02 §2 REMOVE |
| KEEP (corrected) | Generic document 404 for denied and unknown pages (HTTP 404, no shell) | `interact-log.txt`; 03-codex §2; debate/r3c1-codex F |

## 3. Research and benchmark findings that changed a decision

The full tables are in 01 §5 (R1–R22) and 02 §5. Listed here only where a finding moved a decision.

| Source (date) | Finding | Decision effect | Verdict |
|---|---|---|---|
| Carbon data table, carbondesignsystem.com (updated 2026-09-30) | Row sizes 24/32/40/48/64 px, 40 the default; batch bar matches row height; row actions disabled in batch mode | D1 fixed-height bulk bar; D3 40/48 candidate | Adapt |
| SAP Fiori cozy/compact v1-139 (no date) | Compact keeps the font size; one density per page | D3: candidate keeps 14/20 type, density varied by padding | Adopt principle |
| SAP Fiori flexible column layout v1-142 (no date) | Don't start with three columns; Back does not restore layout | D4: approvals-local preview, full page stays the deep link | Adapt |
| Notion side peek, Linear peek (no date) | Nonmodal record preview | D4 pilot (E3) | Adapt, conditional |
| GitHub/Linear palettes; Geist Command Menu (no date) | Records, actions and recents in palette; ~30-item grouping; `aria-live` count | D2: actions now, records as an optional pilot | Adapt |
| Polaris IndexFilters → shopify.dev migration (no date) | Keep controls visible on failure; edited view exits saved view | Confirmed existing behaviour (03-codex §2) | Keep |
| NN/g notifications 2024-01-17; Linear/GitHub inbox docs | Toasts are missed; inbox needs retention rules | D5: persistent queue entry first, notifications later | Adapt |
| W3C WCAG 2.2 (Rec. 2024-12-12) | 2.4.11 focus not obscured; 2.5.8 24 px or spacing | Acceptance criteria in §17 | Adopt |
| NN/g AI hallucinations 2025-02-07; Linear triage suggestions | Suggest-then-human-decides; hallucination risk in finance | AI stays Experimental | Adopt (limit) |
| Next.js BFF guide (updated 2026-11-06) | Server reads direct, client through route handlers | D12: keep the Prefetch/BFF split | Adopt |
| GOV.UK error summary (no date) | Summary with field links | Keep; test multi-error focus | Keep |

**Unreachable** (01 §5; 02 §5; research subagent logs):
- Salesforce App Launcher, density help and LWC docs (403 or empty);
- SAP My Inbox;
- Atlassian notifications;
- Stripe saved views;
- Linear AI page (404).

Pages were fetched by `curl` by Claude's research subagents, not re-read by Claude.

## 4. Target product positioning

A foundation for internal enterprise apps (ERP, HRIS, finance, approvals, reconciliation) that ships:
- the expensive, risky parts working and tested: access, audit, maker-checker, connectors;
- daily operation that is safe under delay;
- findability by keyboard and by visible controls;
- a reference flow a downstream team can copy.

It is not an ERP and not a component gallery:
- the showcase is gated out of shipped navigation (D10);
- domain modules stay in derived apps.

The differentiator is a working approval loop with honest queue states and audit, visible on first run of the non-production demo (D5, D7). The differentiator is not visual novelty. This is an opinion of both agents (01 §6, 02 §6), not market-tested.

## 5. Multi-persona UX evaluation

**Personas are UNVALIDATED.** `docs/product.md:9` says they were derived without user research, and both agents ran no user sessions.

| Persona | What works (evidence) | What fails (evidence) | Addressed by |
|---|---|---|---|
| Frequent operator (clerk, bulk work) | URL filters, saved views, bulk with select-all ≤ 1,000 | Hidden-row bulk target; search one click deep; 12 rows per screen; row actions hidden at rest | D1, D3, D8 |
| Approver | Decision page with chain and override reasons; self-approval refused | No signal outside the queue; capped empty queue says "Nothing waits"; facts after the action below 1280 px | D5, D6 |
| First-day user (incl. Gen Z) | Clear labels, impact copy, `?` shortcut list | Global search finds pages only; icon-only rail at 1024; scope of Users vs the Demo space switcher unclear (hypothesis, 02 §4) | D2, D8 |
| Viewer / auditor | Activity log, CSV, permission-gated dashboard parts (`dashboard/service.ts:27`) | Home has no task content | D5 (home summary) |
| Admin | Rank-aware forms, blocked-action reasons, confirms | User detail ≈ 1,950 px; three of seven sections empty at full height | D9 |
| Keyboard / AT user | Skip link, 2 px focus on 30 tab stops, single-key off switch | Focus lost after palette navigation; screen reader UNVERIFIED | D2, D11 |
| Downstream developer | Module recipe, architecture and contract tests | 85,367-byte `AGENTS.md`; extension contracts spread over `nav.ts`, `page-guard.ts`, `queries.ts`, `prefs.ts`, the API registry (02 §4) | D14 |

## 6. Feature and capability map (reconciled, D10)

**Classes:**
- CF: Core Foundation;
- OM: Optional Module;
- RI: Reference Implementation;
- EX: Experimental;
- OOS: Out of Scope.

**Text agreed:** r5a-codex 3 and r5a-claude 5. Paths under `apps/web/src/` unless absolute.

| Capability | Class | Status |
|---|---|---|
| Application shell, breadcrumb, theme, preferences | CF | Exists: `components/shell/`, `lib/shared/prefs.ts`, `styles/palettes.css` |
| Sidebar and navigation | CF | Exists; IA regroup planned (D8, D10): `lib/shared/nav.ts` |
| Workspace switching | CF | Exists (spaces): `features/spaces/`; scope labels planned (D8) |
| Page palette | CF | Exists: `components/shell/palette-dialog.tsx` |
| Navigate-only palette actions | CF | Planned (D2), on NAV items via `pagePerm` |
| Live record search | OM | Pending E1 |
| Record recents | OM | Deferred |
| Favorites | OM | Missing; saved views and queue entry reopenable on their own surface |
| Notifications / approval mail | OM | Partial: toasts exist, durable notices absent; mail later, with revalidation, dedupe, retry, only on a demonstrated requirement (D5) |
| Advanced tables, filters, saved views, columns | CF | Exist: `packages/ui/src/ds/data-table.tsx`, `filter-layout.tsx`, `/api/me/views` |
| Selection scope and safe transitions | CF | Contract planned (D1); Users is the bulk reference |
| Bulk actions | CF contract, RI in Users | Exists: `features/users/` |
| Actionable feedback, deterministic guidance, access explanations | CF | Exist: `BlockedButton`, empty states, `failure.tsx` |
| Nonmodal record preview | RI (Approvals) | Missing; conditional on E3 (D4) |
| Master-detail split | RI | Missing; not planned beyond E3 |
| Complex forms | CF | Exist: `packages/ui/src/ds/{form-layout,form-wizard}.tsx`, `use-form.ts` |
| Smart defaults | CF | Exist: Viewer and Active preset on new users (`features/users/user-form.tsx:71-72`); remembered list views |
| Inline editing | OM | Missing (an optimistic menu status change is not inline editing; r3c1-codex F) |
| Approval workflows, maker-checker | OM + RI | Exist: `apps/api/src/modules/approvals/` |
| Audit trails | CF | Exist: `modules/audit`, `/audit/*` |
| Activity timeline | CF component, partial | A per-record approval timeline exists (`features/approvals/request-chain.tsx` with `ds/timeline.tsx`); general reuse for users and projects is partial |
| Export / import | CF / OM | Audit CSV export exists; records import missing |
| Permission-aware interactions, generic 404 | CF | Exist: `lib/server/page-guard.ts`, `pagePerm` |
| Keyboard shortcuts | CF | Exist: `lib/shared/shortcuts.ts`, `shortcuts-dialog.tsx` |
| Quick actions | CF | Row `ActionMenu` and `PageHeader` actions exist; palette actions planned (D2) |
| Responsive layouts | CF | Exist: three Playwright projects (`apps/web/playwright.config.ts`) |
| Context preservation | CF | Partial; queue row return planned (D4) |
| Loading, empty, error, denied states; exception handling | CF | Exist: `app/(main)/error.tsx`, `packages/ui/src/ds/failure.tsx`, `ChunkBoundary`; three-state queue truth planned (D5) |
| Localization | OM (06 O1: English at launch) | Missing: 0 files match `next-intl\|useTranslations\|i18n` |
| AI assistance, NL search, smart filters, summaries | EX | Missing |
| Intelligent form assistance | OOS | Missing |

## 7. Recommended visual direction

**Explored:**
- **Claude:** "Ledger" (dense, flat, task-first) and alternative "Canvas" (always-on split view) (01 §7).
- **Codex:** "unified work surface" and alternative "persistent queue and detail, 38/62 split" (02 §7).

Both ranked their split-view alternative second, for the same reasons: 1024 px and phone become a different navigation mode, and every list route gains a nested detail slot.

**No prototype was built.** No direction was compared in rendered form. Values below are proposals, except where marked as existing.

**Recommended (D3, D9):** one working surface that keeps the existing token system.

| Area | Value | Why (usability / craft / consistency / a11y / implementation) |
|---|---|---|
| Surfaces | At most 2 levels (sheet → card) on screens that opt in; the first screens opted in are approval request and User detail. `Panel` keeps its existing `tray` default elsewhere. | A card inside a tray wastes space and blurs hierarchy (`desktop-light-ds.png`). Scoped opt-in avoids restyling 112 `Panel` uses in 42 files at once (`ds/panel.tsx:34`; r5a-codex 2). |
| Work-screen composition | Item and scope, then a plainly worded state or next step, then facts and at most one branded primary action, then history. On approval requests below 1280 px, material facts precede the decision as specified in D6. Status uses a word plus a mark. | Recognisable family without decoration (r4-codex 4). Verified by DOM and visual order on approval request and User detail at 1440 and 390 px in both themes (D9, r5c-codex 9). |
| Type | Existing scale kept: body 14/20, title-1 22/28, title-2 15/22, label 12/16 (`base.css:107-116`). Task-critical helper text 11 px → 12/16. 13/18 table text only if E2's denser geometry still blocks an evidenced task. | Text floor matches every system read (01 R4). Claude's 20/28 h1 proposal is not carried: no evidence it helps. |
| Density | Comfortable default (44/52 px) until E2. Candidate 40/48 px reached by cell padding (`py-1`) at 14/20. Compact fixed to render its tokens. 44 px touch targets under `pointer: coarse` unchanged. | Padding, not type, sets the floor: 36 + 12 + 1 = 49 px (`ui/table.tsx:98`). Fiori keeps the font size. E2 decides on human results (D3). |
| Colour roles | Existing roles. One primary action role per flow, contrast checked in every palette. Whether the primary is flat or gradient is decided in the surface slice on screenshots. | Green entry vs dark submit is inconsistent (Measured, `round2/r2-log.txt` E). The flat-vs-gradient choice is reversible (03-codex minor). |
| Spacing | 4 px grid: 4/8/12/16/24/32 (both 01 §7 and 02 §7) | Same scale in both proposals |
| Motion, radius | Unchanged tokens (`motion/tokens.ts`; radius 10/16/20) | Codex withdrew new values (r3c1-codex F); no user problem shown |
| Iconography | Existing Hugeicons adapter; visible text on ambiguous actions (02 §7) | Icon-only rail at 1024 is hard to read (02 §2) |

## 8. Application shell and information architecture (D8, D10)

**Navigation groups** (01 §7; Integrations rename and configuration grouping agreed in 03-codex §1.6). This regroup and the rename happen after detail hierarchy (W2-2); wave 1 adds only the scope labels and search trigger its flows need (D13):
- Work: Home, Approvals with a stable "Waiting for me" link, Projects
- People and access: Users, Roles, Permissions, Members
- Configuration: Workflows, Approval rules, Integrations (renamed from "Open API"), Call log
- Audit: Activity log, Sign-in log

**Rules:**
- "Waiting for me" appears where an adopting app exposes Approvals, with no flag and no shell eligibility read (r5a-codex 5, accepted by Claude here).
- Scope is labelled on each destination: organisation-wide vs space (02 §4, D8).
- Search jobs are distinct:
  - list control "Search <records>";
  - palette trigger "Go to a page or task", shown in the drawer when the phone header has no room (r4-codex 3).
- Phone: refresh moves into the list toolbar; one header row (02 §2, D8).
- 1024 px rail: a named way to reveal labels (02 §7).
- Showcase: one deployment-wide policy shared by navigation, palette and direct routes. It is on in development and E2E, and opt-in for downstream deployments (D10).
- Denied and unknown pages keep the generic document 404 and the Dashboard escape (D12).
- Not carried: moving Profile into the account menu (01 §7). It is a Claude proposal nobody debated and has low value. It stays optional in wave 2.

## 9. Design system architecture (as this kit has it)

| Layer | Where | Change |
|---|---|---|
| Tokens | `packages/ui/src/styles/{tokens,base,palettes}.css`, `tokens.test.ts` | Density candidate (D3); 12/16 floor; Panel contrast pairs updated with any Panel contract change (D9) |
| Primitives | `packages/ui/src/ui/` (22 `.tsx`), `motion/` (10) | `TableCell` padding variant for density (D3) |
| Components | `packages/ui/src/ds/` (91), `charts/` (12) | `DataTable` selection contract and fixed-height bulk bar (D1); visible search slot (D8) |
| Vendored | `packages/ui/src/affect/` (73 `.tsx`, `packages/ui/src/affect/README.md`; outside lint/types/tokens) | Unchanged. Screens keep using `ds`/`ui` first (AGENTS §1); showcase gated (D10) |
| Patterns | `PageHeader`, `FilterLayout`, `Panel`, `FormFooter`, `ConfirmActionDialog`, `BlockedButton` | Added: work-screen composition (D9); three-state results (D5); selection contract (D1) |
| Templates | `page.tsx` (guard + `Prefetch`) + feature screen + `loading.tsx` (AGENTS §1, §13) | Unchanged; extension walkthrough documents them (D14) |
| Applications | `apps/web/src/features/` (11 folders) | Users = bulk reference; Approvals = queue and maker-checker reference |

**Guardrails that make this hold:** `architecture.test.ts`, `tokens.test.ts`, `boundaries.test.ts`, `conformance.test.ts`. Any Panel contract change updates its standard (`design-system.md` §3.4), its token tests and the representative captures together (r5a-codex 2).

## 10. Enterprise interaction patterns

- **Lists:**
  - server-side `DataTable`;
  - visible record search plus Filters with an applied count;
  - row actions visible at rest;
  - the bulk bar replaces the toolbar at the same height;
  - while results change, selection and mutations are frozen on placeholder rows;
  - on settlement, explicit page selection contains only ids in the current result;
  - all-matches is a separate scope tied to the settled filters, authorized on submission and invalidated on a scope change;
  - the shown count and the confirmation state which scope is used (D1; `users-page.tsx:104-110`, `users/service.ts:334-342`).
- **Errors:** keep controls visible; a paging failure keeps a way back to the last settled page (03-codex §2).
- **Detail:** composition pattern (D9). Empty sections collapse to one line with their action (03-codex §1.4).
- **Approvals:**
  - three result states on home and queue: complete with results, complete and empty, incomplete; home and queue agree on status and next action;
  - the home read reuses the inbox query and is invalidated on decisions (D5);
  - an incomplete result never says "Nothing waits for your decision";
  - return always restores the originating filters, page and scroll; row focus goes to the original row if it still exists, otherwise the next eligible row, otherwise the heading; an out-of-range page is clamped to a valid one (D4);
  - below 1280 px, subject, change, requester, current step and material rule inputs come before the note and decision controls; a failed submit keeps the note and scroll position (D6).
- **Maker-checker:** the asker never decides; Superadmin override needs a reason. Demo data is created through the same service rules (D7).
- **Permission-aware:** palette actions shown by `pagePerm(href)`; route guards unchanged; every read authorized on the server (D2, D12).
- **Forms:** error summary plus inline errors kept; first-invalid focus exists (`use-form.ts`); verify the multi-error focus path during rollout (02 §9.2).
- **Import:** optional module, not planned.
- **Export:** existing Audit CSV.

## 11. Reference implementation strategy

| Reference | Demonstrates | Planned change |
|---|---|---|
| Users | List, bulk, form, detail, rank rules | D1 selection contract, D8 toolbar, D9 detail composition |
| Projects | How a new module is added (AGENTS §13) | D14 walkthrough validated by a maintainer following it |
| Approvals | Maker-checker, queue, decision, audit | D5–D7: seed, truthful queue, informed decision; E3 preview pilot |
| Integrations | Connector, secrets review, call log | Keeps its reference capabilities; only its nav label changes ("Integrations", after W2-2) |
| Design system | Catalog for developers | Gated from shipped nav (D10) |

A shared preview component is extracted only after a second consumer confirms the need. The named second consumer is Users, for a read-only comparison of roles and last sign-in across three accounts (D4).

## 12. Claude vs Codex: where we started and who moved

| Topic | Claude start | Codex start | Moved, on what evidence |
|---|---|---|---|
| First priority | Palette with records (01 §9 #1) | Bulk selection race (02 §9 #1) | **Claude moved:** the race was reproduced in `round2/r2-log.txt` A. |
| Palette scope | Core with records, actions, recents | Pages only; global search Optional | **Both moved:**<br>• Claude: records Optional, recents deferred, because of Codex's stale-label risk (03-codex §2).<br>• Codex: navigate-only actions in wave 1 and the ≥ 3-action E1 bar (r3c2-codex T1). |
| Density | 40/48 px default, 13 px cells, ≥ 16 rows | Keep 44/52, 14 px | **Both moved:**<br>• Claude withdrew 16 rows and the 13 px default after Codex's 49 px Compact measurement (r3c1-claude F1, F2).<br>• Codex accepted 40/48 as a candidate (r3c1-codex T2).<br>• Both dropped row-count gates after Claude's floor arithmetic (r4-claude 1, r5a-codex 1). |
| Preview | Core peek on 3 modules | Approvals-only, after reliable return | **Claude moved** (r3c1-claude T3). **Codex accepted** Users as the named second consumer (r3c1-codex T3). |
| Approval attention | Badge + home + mail + seed | Home queue first, seed | **Claude moved:** dropped the badge; `INBOX_REQUESTS_MAX = 500` makes counts inexact. **Codex added** the persistent entry and the three-state truth (r4-codex 1). |
| Visual values | Flat surfaces, 20/28 h1 | Motion 100/150 ms, radius 12/8 | **Codex withdrew** its motion and radius values (r3c1-codex F). **Claude drops** 20/28 here. |
| Denied page | REFINE: in-shell | KEEP: generic 404 | **Claude moved:** `notFound()` runs before streaming; status parity is unproven (03-codex §2). |
| Waiting-for-me visibility | From approver eligibility (r4-claude 5) | Stable link where Approvals is exposed | **Claude moves here:** space triggers have no global `viewPerm`, and an eligibility read at shell level adds queries (r5a-codex 5). |
| Seed actors | Default maker and approver | Demo Superadmin and Admin | **Claude moves here:** Maker and Approver lack `workflow.manage` and `project.edit` (`seed/roles.ts`; r5a-codex 6). |
| Seam ownership | One owner across waves 1–2 (owner gate) | Serialize, alternate per §14 | **Claude moves here:** serialization removes the concurrency risk that motivated the gate item (r5a-codex 7). |
| AGENTS.md | Split it | Walkthrough | **Claude withdrew:** 53 references in 31 files (r4-claude). |
| Scores | 6.50 (later 6.48) | 6.65 | No delta ≥ 1.5. Both explained in 03 §4. |

## 13. Decision and disagreement log (detail in 04-decision-log.md)

All decisions are final. Where both step-C reviews signed the same position in different words, 04's wording is the reference.

| ID | Outcome (one line) | Status |
|---|---|---|
| D1 | Safe bulk transitions and a fixed-height bulk toolbar first. On settlement, page selection holds only current ids; all-matches is a separate scope tied to the settled filters, authorized on submission, invalidated on scope change, and stated in count and confirmation | Agreed |
| D2 | Arrival focus fix; navigate-only palette actions on NAV via `pagePerm`; record search Optional pending E1 (zero stale labels after superseded responses and after account, space and permission changes); recents deferred | Agreed |
| D3 | Comfortable default until E2; candidate 40/48 via padding at 14/20; 12/16 floor; E2 tie rule as 04 D3; capacity is diagnostic | Agreed |
| D4 | Full-page return always restores filters, page and scroll; row focus is conditional on the row still existing; out-of-range page clamped (§10); approvals-local preview via E3; Users roles as second consumer | Agreed |
| D5 | Seeded loop; stable Waiting-for-me link where Approvals is exposed; one server-authorized home read reusing the inbox query and invalidated on decisions; three-state truth and the same next action on home and queue; no badge, no shell poll, no flag; mail later | Agreed |
| D6 | Below 1280 px: subject, change, requester, current step and rule inputs before the note and decision controls; to be validated at 1024 and 390 px (the populated phone flow is UNVERIFIED today, §19); note and scroll kept on failure | Agreed |
| D7 | Non-production seed through service rules with authorized separate demo actors (or explicitly provisioned fixture permissions); idempotent; seed-twice-then-decide test | Agreed |
| D8 | Visible "Search <records>", palette "Go to a page or task", scope labels, phone refresh in toolbar; nav regroup and rename timed by D13 | Agreed |
| D9 | Scoped flat surface on approval request and User detail; composition order with the D6 exception; one branded primary role; motion and radius unchanged | Agreed |
| D10 | One reconciled map (§6); one showcase policy across nav, palette and routes | Agreed |
| D11 | Each slice captures the screens it touches; full representative set before any shared Panel or token change; time reference in a dedicated test fixture; palette keyboard regression pinned | Agreed |
| D12 | Every read authorized on the server; generic document 404 kept | Agreed |
| D13 | Wave 1 keeps only the scope labels and search trigger it needs; nav regroup and Integrations rename after detail hierarchy; manual device and AT checks before optional accelerators; overlapping DataTable/toolbar/Panel work serialized; owners alternate per §14 | Agreed |
| D14 | `AGENTS.md` stays single; Projects walkthrough tested by a maintainer; README budget corrected to 300 KiB | Agreed |
| D15 | Operator-facing targets need an unaided first task and a repeated task; a passing pilot only licenses its own promotion; scripts prove mechanics only | Agreed |
| D16 | Launch language: English at launch, no W1-0 (06 O1) | Decided by gate owner |
| D17 | Scripted proxies; W2-5 removed from authorized scope; wave 3 not authorized (06 O2) | Decided by gate owner |

## 14. Baseline quality scorecard (existing product at `b940052`)

| Criterion | Weight | Claude | Codex | UNVERIFIED parts |
|---|---:|---:|---:|---|
| Usability and interaction efficiency | 20% | 6 | 6 | No operator sessions |
| Visual craftsmanship | 15% | 6 | 7 | WebKit, real devices |
| Enterprise readiness | 15% | 7 | 7 | Production deployment, real IdPs, TLS |
| Design system consistency | 10% | 7 | 7 | — |
| Developer experience | 10% | 6.5 | 7 | No independent maintainer onboarding |
| Maintainability and scalability | 10% | 7 | 7 | Load and concurrency at scale |
| Accessibility | 10% | 7 | 6 | Screen reader, 2.4.11 under sticky layers |
| Performance | 5% | 7 | 7 | LCP, INP, field data, deferred chunks |
| Product differentiation | 5% | 5 | 6 | No market or user comparison |
| **Weighted total** | 100% | **6.50** | **6.65** | |

**Sources:** 01 §11 and 02 §11. Claude's revised view after Round 2 is 6.48 (accessibility 6.5, differentiation 5.5; 03-claude §4). Codex kept its Round 1 scores (03-codex §4).

## 15. Proposed quality targets (targets, not measurements)

| Criterion | Claude target | Codex target | Evidence that would prove it |
|---|---:|---:|---|
| Usability | 8 | 8 | Unaided first task and repeated task: correct destination, understood scope, outcome and return (D15); selection correct under delay. Each E1–E4 result is recorded on its own; a passing pilot only licenses its own promotion; human outcomes stay UNVERIFIED when only scripts run |
| Visual craftsmanship | 8 | 8 | ≤ 2 surface levels on opted-in screens; no task text < 12 px; product captures in both themes (D11) |
| Enterprise readiness | 8 | 8 | Seeded approval loop end to end; truthful queue states; role and space conformance tests |
| Design system consistency | 8 | 8 | Composition pattern and Panel contract documented and tested; palettes pass contrast |
| Developer experience | 7.5 | 8 | A maintainer adds a guarded list using the walkthrough (D14) |
| Maintainability | 7.5 | 8 | Shared seams fixed once (DataTable, palette); no new dependency |
| Accessibility | 8 | 8 | Manual keyboard and screen-reader pass on login, Users, approval decision; 2.4.11 and 2.5.8 measured |
| Performance | 7.5 | 8 | Budget held; lab LCP/INP for 3 routes on cold and warm profiles |
| Differentiation | 7 | 8 | Operator can explain what an approval changed (r4-codex 7) |
| **Weighted** | **7.83** | **8.00** | Both are targets (aspirations), not results |

## 16. Prioritized implementation roadmap (after owner approval)

**Rules for every unit:**
- One implementation owner per unit; the other agent reviews.
- Owners alternate (§14).
- DataTable, toolbar and Panel units run serially (D13).
- Each unit ships with its acceptance tests (§17), and with the captures of the screens it changes (D11).

Units are listed in order.

**Wave 1 — safety, findability, the approval loop**

| Unit | Content | Depends on | Owner / reviewer |
|---|---|---|---|
| W1-1 | Safe selection during query transitions; fixed-height bulk toolbar (D1) | — | Codex / Claude |
| W1-2 | Keyboard arrival focus after palette and route navigation; pinned palette keyboard e2e (D2, D11) | — | Claude / Codex |
| W1-3 | Capture fixture: dedicated test fixture with matched server and browser time references; captures of the screens W1-4 touches (Users list and detail, Dashboard), desktop and phone, both themes (D11) | — | Codex / Claude |
| W1-4 | List toolbar: "Search <records>", Filters with count, row actions at rest, phone refresh in toolbar (D8) | W1-1, W1-3 (serial) | Claude / Codex |
| W1-5 | Scope labels; palette trigger label (D8). The wider nav regroup waits for W2-2 (D13) | W1-2 | Codex / Claude |
| W1-6 | Navigate-only palette actions on NAV with `pagePerm`; architecture test extended (D2) | W1-2 | Claude / Codex |
| W1-7 | Approval demo seed through service rules; seed-twice-then-decide test (D7) | — | Claude / Codex (06 O5) |
| W1-8 | Approvals: three-state truth on queue and home summary; stable Waiting-for-me link; return to the queue row (D4, D5) | W1-7, W1-3 | Claude / Codex |
| W1-9 | Request page: facts before the note and decision; note and place kept on failed submit; populated approval decision capture added (D6, D11) | W1-7, W1-3 | Codex / Claude |

No W1-0: the gate owner chose English at launch (06 O1). Localization stays an Optional Module outside waves 1–2.

**Wave 2 — detail, navigation, surfaces, density, coverage** (in this order: r5a-codex collisions, r5a-claude 6, D13)

| Unit | Content | Owner / reviewer |
|---|---|---|
| W2-1 | Detail hierarchy: composition pattern on approval request and User detail; empty sections collapse (D9) | Claude / Codex |
| W2-2 | Nav regroup and "Integrations" rename (D8, D13) | Codex / Claude |
| W2-3 | Scoped flat surfaces on approval request and User detail; Panel standard, `tokens.test.ts` and captures together; one primary role. Requires the full representative capture set (Users list and detail, Dashboard, populated approval decision) (D9, D11). Built in its own worktree; not merged until the gate owner compares its captures with the W2-1 result on the same screens (06 O4) | Claude / Codex |
| W2-4 | Task-critical text 11 → 12/16; Compact renders its tokens (D3) | Codex / Claude |
| W2-5 | E2 density comparison; apply the result (D3). **Not authorized** (06 O2): comfortable stays the default | — |
| W2-6 | Showcase policy across nav, palette and routes (D10) | Codex / Claude |
| W2-7 | Manual device and AT coverage of wave-1 flows; 2.4.11 under sticky layers (D13) | Claude / Codex |
| W2-8 | Projects extension walkthrough; README budget corrected to 300 KiB gzipped first-load JS per reported route, excluding deferred chunks (D14) | Codex / Claude |

**Wave 3 — conditional backlog, not authorized** (06 O2: E1 and E3 cannot pass without operators). Pilots are each gated by their own experiment. Owner and reviewer alternate when a unit is scheduled.

| Unit | Content | Condition |
|---|---|---|
| W3-1 | E1 live Users record source in the palette | E1 passes |
| W3-2 | E3 approvals preview; shared extraction only after the Users second consumer | E3 passes |
| W3-3 | Notifications / approval mail with recipient revalidation, dedupe and retry | A separately demonstrated requirement |
| W3-4 | Record recents | E1 shows revalidation works |

## 17. Acceptance criteria (wave 1) and experiments

**Wave-1 acceptance.** Each unit also passes `bun run check` and its related e2e.

- **W1-1:**
  - With the next `/api/users` held, selection controls and bulk actions on placeholder rows are disabled.
  - On settlement, explicit page selection contains only ids in the current result.
  - All-matches is a separate scope tied to the settled filters, authorized on submission and invalidated on a scope change.
  - The shown count and the confirmation state which scope will be used.
  - Covered for filter, sort, paging, retry and cancel.
  - The bulk toolbar replaces the toolbar at the same height: the `thead` top does not move (Codex's measured method: 228 → 276 px today).
- **W1-2:**
  - After ⌘K → Users → Enter, focus is on the destination heading or results target, not `body`.
  - Esc in the palette returns focus to the invoker.
  - A pinned e2e covers this and runs on cmdk and React upgrades.
- **W1-3:** captures are stable across two runs on different days; server- and browser-rendered times match the fixture.
- **W1-4:**
  - Search is visible without opening Filters.
  - The Filters button shows the applied count.
  - A row action trigger is visible at rest on fine pointers.
  - At 390×844 the header is one row and refresh sits in the list toolbar.
  - Full records visible and the first-record y are recorded (diagnostic).
- **W1-5:**
  - Users and Projects state "organisation-wide"; space pages name the space.
  - The palette trigger reads "Go to a page or task"; on phone the text appears in the drawer.
- **W1-6:**
  - "Create user" is shown only to holders of `pagePerm("/users/new")` (`user.create`).
  - The architecture test rejects an unknown action href or a guard mismatch, with allowed and denied actors.
  - Actions only navigate.
- **W1-7:**
  - The seed is refused in production and creates waiting, approved and rejected examples through service rules with authorized demo actors.
  - Running it twice creates no duplicates.
  - A test decides the remaining request through the API.
- **W1-8:**
  - Home and queue show the same status and the same next action.
  - Click-through from home to the queue is tested with zero, one and capped-zero results.
  - Capped-zero never reads "Nothing waits for your decision" and offers narrowing plus All requests.
  - Unauthorized viewers see no records or hints.
  - Unrelated routes make no approval request.
  - Return always restores the originating queue filters, page and scroll.
  - Row focus returns to the original row if it still exists, otherwise the next eligible row, otherwise the heading. An out-of-range page is clamped to a valid one.
  - The home read reuses the inbox query and is invalidated on decisions.
- **W1-9:**
  - Below 1280 px, subject, change, requester, current step and material rule inputs come before the note and decision controls in DOM reading and visual order.
  - To be validated on populated requests at 1024 and 390 px; before acting, the reviewer can identify what changes and who asked.
  - A failed submit keeps the note and scroll position.
  - Verified with touch and keyboard on a populated request.

**Experiments (all post-approval; none is pre-gate):**

| ID | Built or measured | Pass rule (final) | Source |
|---|---|---|---|
| E1 | One read-only Users source in the palette vs the finished list flow, starting from Approvals: "open Citra Utama". An unaided first attempt per operator is logged first (wrong entries, time to first correct action). | Pass if all of:<br>• each participant individually saves ≥ 3 actions (key chord or pointer action = 1, identical typing excluded);<br>• correct results;<br>• at most one lookup per settled query in the normal success path;<br>• superseded requests canceled;<br>• 0 stale labels after superseded responses and after account, space and permission changes.<br>Else list search stays the record path. | r3c2-codex T1, r4-codex 3, r5a-claude 3, r5c-codex 2 |
| E2 | Users (identity) and Permissions (default row), comfortable vs 40/48 px at 14/20, after toolbar compaction; 25 rows, matched tasks, counterbalanced order | Change the default only if all of:<br>• neither operator makes more identification or pointer errors or is slower on matched repeated tasks;<br>• at least one is faster;<br>• contrast, axe, 2.5.8 and focus pass at the agreed desktop, tablet and phone widths in both themes.<br>Capacity, heights, first-row y and full rows are diagnostics. Proxy-only results cannot establish a human improvement. Not run under 06 O2. | r5a-codex 1; 04 D3 |
| E3 | Wide read-only approvals preview vs full page with reliable return (D4); the return baseline is tested first; same seeded queue; novice and frequent reviewer | Pass if all of:<br>• both finish faster;<br>• no added wrong opens;<br>• focus moves into the preview on open and back on close;<br>• filters, page and scroll are restored; the originating row keeps focus when it still exists, otherwise the next eligible row, then the heading;<br>• an out-of-range page is clamped to a valid one;<br>• deep links and the full-page fallback work at 1024 and 390 px.<br>Decisions stay on the full-page route. Not run under 06 O2. | r3c2-codex T3; 04 D4 |
| E4 | Home summary and queue with 0, 1, 300 and > 500 candidates, an eligible request beyond the window, and an unauthorized viewer; click-through from home with zero, one and capped-zero | Pass if all of:<br>• home and queue agree on status and next action;<br>• exact results only when complete;<br>• capped results marked in words at both stops;<br>• 0 unauthorized records or hints;<br>• keyboard-reachable link;<br>• no approval fetch on unrelated routes;<br>• the 300-candidate inbox read stays under the existing ceiling of < 25 queries (`requests.test.ts`). | r5a-codex 8, r4-codex 1 |

## 18. Owner decisions (decided by the gate owner, 06-gate-decisions.md)

**D16 — Launch language**
- **Options:**
  - (A) English at launch; localization later as a module.
  - (B) Bahasa Indonesia at launch, with message catalog, locale formatting and translated QA.
- **Claude:** no language preference. Decide before the first unit that adds UI copy, because wave-1 units add strings across `apps/web/src/features/` (96 `.tsx` files today) and retrofit cost grows per wave (r4-claude).
- **Codex:** recommends English first, absent a confirmed adopter requirement for Bahasa Indonesia (r5c-codex 16). Reason: confirmed adoption needs take priority over retrofit cost (04 D16).
- **Roadmap effect:**
  - (A) roadmap unchanged.
  - (B) W1-0 (catalog and locale formatting) precedes any unit that adds copy, including earlier units if they add copy (r5c-codex C9); wave 1 lengthens. Effort UNVERIFIED.
- **Gate owner's decision (06 O1):** (A) English at launch; no W1-0. Reopen if the sponsor names an adopting app that needs Bahasa Indonesia UI at launch.

**D17 — Operators vs scripted proxies**
- **Options:**
  - (A) The owner provides one novice and one frequent operator for E1–E3 and the D15 targets (about 30 minutes per experiment, an estimate).
  - (B) Scripted proxies only.
- **Claude recommends A:** after the row gate was dropped (D3), E1–E3 decide only on human results (r4-claude escalations).
- **Codex recommends A when available:** the choices require actual usability comparisons (04 D17; r5c-codex 17).
- **Roadmap effect:**
  - (A) W2-5 (E2) and wave 3 decide on evidence.
  - (B) ship the foundation mechanics; hold comfortable density and the optional promotions; mark human benefits UNVERIFIED.
  - Either way, E4 stays a deterministic post-approval check, and operator scheduling does not hold the independent safety unit W1-1 (r5c-codex 17).
- **Gate owner's decision (06 O2):** (B) scripted proxies. Comfortable density stays the default; W2-5 is removed from the authorized scope (W2-4 stays); wave 3 is not authorized; human benefit claims stay UNVERIFIED. Reopen if the sponsor provides one novice and one frequent operator.

**Additional owner option (not a recommendation): visual prototype before approval**
- No visual prototype was built in this review. The brief's §10 allows one.
- The owner may ask for a two-direction prototype of one workflow before approving. The candidates from §7 are:
  - the recommended scoped flat surface;
  - a split-view alternative (Claude's "Canvas" in 01 §7, or Codex's "persistent queue and detail" in 02 §7).
- It would use the Users list or approval queue, on the same seed.
- **Cost:** delay to wave 1, effort UNVERIFIED. It does not change the safety units, which do not depend on visual direction.
- **Gate owner's decision (06 O4):** no separate prototype. W2-3 is built in its own worktree and not merged until its captures are compared with the W2-1 result on the same screens; outcomes: adopt scoped, adopt kit-wide with a plan, or drop.
- **Gate owner's implementation mechanics (06 O5):** W1-7 owner Claude, reviewer Codex; DataTable, toolbar and Panel units serialized (D13).

## 19. Sources, assumptions, risks and limitations

**Never verified by either agent:**
- screen reader, WebKit/Safari, real devices;
- field or lab LCP and INP;
- production deployment, real Google/Apple/LDAP, TLS;
- load and concurrency at scale;
- operator behaviour;
- the populated approval decision at phone width (r4-codex 2, source only).

**Research limits:**
- Claude's sources were fetched by subagents with `curl`. Unreachable sources are listed in §3.
- Codex's research has 7 rows with several undated sources (02 §5).

**Assumptions:**
- Personas are unvalidated (`docs/product.md:9`).
- Costs in 01 §9 and 02 §9 are estimates.
- The Bahasa Indonesia need is a hypothesis.

**Risks:**
- Every visual unit regenerates captures.
- The palette depends on `cmdk` 1.1.1.
- Early-press uses the private React key `__reactProps$` (`early-press.ts:27`).
- The approvals home read adds per-view cost; E4 bounds it.
- A scoped flat surface leaves two surface styles in the kit until the remaining screens opt in.

**Measurement differences, both recorded:**
- Bundle sizes for Integrations detail and Users: 270.9/260.8 vs 270.4/260.4 KiB.
- Phone first record: card top y = 501 (Codex), inner link y = 512 (Claude).
- User detail height: 1,963 vs 1,947 px (screenshot vs `scrollHeight`).

None changes a decision.

**Not done:** no prototype built, no direction rendered side by side, no experiment run.

## Not applied

None. Every r5c-codex item was applied. I checked three of them against the code before applying:
- C5: `find packages/ui/src/affect -name "*.tsx" | wc -l` → 73.
- C7: `user-form.tsx:71-72` → Viewer and Active defaults.
- D1: `users-page.tsx:104-110` → the filter or ids scope.

## Review trail

- **Applied from r5c-codex:**
  - Decisions: D1, D2, D4, D6, D9, D13, D15, D16, D17 (signed texts); D3, D5, D7, D11 (already matched; statuses finalized).
  - Corrections: C1 (KiB units), C2 (CSV cap is audit-only), C3 (sampled wording, card and link y), C4 (bulk chronology), C5 (73 files; `use-form.ts`), C6 (multi-error focus is a rollout check), C7 (smart defaults, quick actions, responsive and exception rows; timeline and notifications status; UNVERIFIED meaning), C8 (non-production demo; conditional backlog; Integrations label only), C9 (dependency and gate wording), C10 (title, statuses).
- **Applied from r5c-claude** (my own step-D list): D6 exception in the composition order; per-slice captures with W1-9 after W1-7; Codex's D16 and D17 recommendations; all statuses final.
- **Added per the step-D brief:** the prototype owner option in §18.
- **Declined:** none.
- **Closing fix (06 O3, 04 governs):** E1 superseded-response stale labels; E2 widths and themes; D4/W1-8/E3 unconditional restore of filters, page and scroll, conditional row focus, page clamping; D5 home read invalidated on decisions; W1-8/E4 status and next-action parity with zero/one/capped-zero click-through; D6 "to be validated", phone flow UNVERIFIED.
- **Gate decisions recorded (06 O1, O2, O4, O5)** in §1, §13 (D16, D17), §16 and §18; both agents' recommendations kept as written.

## Sign-off — Codex

2026-11-28 — **Not signed**
- D2 / E1: Require zero stale labels when a superseded response arrives, including within the same account and scope.
- D3 / E2: Require the contrast, axe, target-spacing and visible-focus checks at desktop, tablet and phone widths in both themes.
- D4 / E3: Preserve the originating filters and scroll when the row disappears, use a valid page, and make return and page clamping explicit E3 pass conditions.
- D5 / E4: Invalidate the shared inbox query on decisions. Require home and queue to agree on both state and next action for zero, one and capped-zero.
- D6 / C10: Label the populated 1024 and 390 px touch and keyboard checks as planned acceptance. The populated phone flow remains UNVERIFIED.
