# Codex cross-review

Both independent reviews use baseline `b940052789792a3dbae56af41beb4d127f825a0f`. Line references below refer to the [Claude review](01-claude-independent-review.md). Codex evidence comes from the [independent review](02-codex-independent-review.md) and the checks below.

## 1. Preserve

1. **One working surface with type and dividers carrying the hierarchy.** The Users and Dashboard captures support flattening the repeated tray and card treatment without rebuilding the token system. (Claude §7, lines 153–160.)
2. **Put search and Filters in the list toolbar.** This makes record search discoverable at the point of work. Keep the counted facets in the existing panel. (Lines 50–52, 162.)
3. **Replace the toolbar in place when a bulk selection begins.** The current shift is measurable and can move the next checkbox away from the pointer. Combine the fixed footprint with selection safety. (Lines 54, 162.)
4. **Collapse empty sections on record detail.** A short empty state can preserve the section’s name and actions while leaving useful facts and history in view. (Lines 64, 163.)
5. **Give approvals a visible queue and a working first-run example.** A seeded request makes the kit’s distinctive workflow inspectable, and a home entry makes it discoverable to an eligible reviewer. (Lines 141–146, 247.)
6. **Name destinations for the work they do.** “Integrations” describes connectors and call history more accurately than “Open API”. Publishing workflow rules belongs with configuration. (Lines 36, 165.)
7. **Gate the design-system showcase in downstream deployments.** The current visible catalog mixes operator navigation with development material. A deployment gate can serve a preview build and keep developer links usable there. (Lines 38, 270.)
8. **Keep accessibility acceptance tied to actual focus and target size.** Axe results support an automated baseline. Visible, unobscured focus and spacing around small controls need their own check. (Lines 58, 132, 306.)

Claude changed my Round 1 position in three places. I now include a same-height bulk toolbar in the first Users slice, a demo approval fixture in the first approval slice, and compact empty detail sections in the surface pass. I would check basic detail grouping before implementing tabs.

## 2. Challenges and checks

**Method.** I inspected the linked screenshots and logs, read the cited implementations, and ran a focused Playwright probe against a fresh production build of the same tracked web sources and a local API with its own PostgreSQL cluster. The probe used 1440×900 desktop and 390×844 touch emulation with reduced motion. Bun, Node and database isolation followed the Round 1 setup. I did not rerun the full suite, reproduce every viewport, or run an assistive-technology session.

| Claude claim or proposal | Check and result | Implication |
|---|---|---|
| Default 52 px identity rows, compact 44 px and target ≥16 full rows (lines 53, 159, 185–190, 300) | **Reproduced** 52 px and 12 full rows. **Not reproduced as rendered geometry** for compact: Account menu → Compact → reload, `html[data-density=compact]` and first Users row 49 px rounded, still 12 full rows. The 44 px custom property is verified in `tokens.css:289`. `TableCell` in `packages/ui/src/ui/table.tsx` adds 12 px block padding plus a divider to the two identity text lines, so the table can grow past the token. | Fix the measured content floor and test with the existing compact preference before changing the default. At the measured first row top of 268 px, 48 px identity rows fit `floor((900 - 268) / 48) = 13` full rows. At 48 px, showing 16 requires a first row top at or above 132 px and a page size greater than 15. The current size default is 15 in `packages/shared/src/paging.ts`. |
| Bulk selection shifts the table down 48 px (line 54) | **Reproduced.** At the top of Users, measured the `thead` rect before and after checking Admin User. Its top moved from 228 px to 276 px, and full rows visible fell from 12 to 11. Claude's screenshot measures a different point on the header, with the same shift. | Accept the fixed footprint. A replacement toolbar must still keep the active filter and action scope available. Couple this with the pending-selection fix. |
| Paging shows retained rows and failed pages drop pagination and controls (lines 55–56, 123, 162) | **Reproduced in part.** Claude's [log](evidence/claude/interact-log.txt#L48) records attempts with numeric-only locators. I used the actual accessible labels “Page 2” and “Page 3” from `pagination.tsx`. Holding the Page 2 response retained Admin User and set `aria-busy=true`. A controlled 500 on Page 3 hid the pager, kept Views and Filters visible, and restored Page 3 on Try again when the fault was removed. See Claude's [busy](evidence/claude/interact-users-paging-busy.png) and [error](evidence/claude/interact-users-error.png) captures. | Preserve the existing toolbar. For paging failures retain an escape to the previous settled page or deliberately preserve known pager context, including keyboard focus. A first-load failure gives us no trustworthy last-page total. |
| User detail is one long stack of seven panels, 1,963 px (line 64) | **Reproduced in part.** At 1440×900, `document.documentElement.scrollHeight` was 1,947 px for Admin User and `main h2` returned seven headings. Exact height is fixture- and density-dependent. [Claude's capture](evidence/claude/desktop-light-user-detail.png) and `user-detail.tsx:137–175` show the first two panels side by side on desktop, then full-width regions. | Keep the finding about vertical depth and empty panels. Start with an inline empty state and an on-page jump to read or act on sessions and history before introducing tabs with new loading/focus states. |
| Same security dashboard for every role (line 41) | **Reproduced for the Viewer fixture through the capture.** [Viewer Dashboard](evidence/claude/interact-viewer-dashboard.png) shows sign-ins and failures. **Universal wording is contradicted by source.** Viewer holds `audit.view` in `seed/roles.ts`. `dashboard/service.ts`, `DashboardPage` and `dashboard.test.ts` omit audit-only failure figures and recent activity for users without it. I did not rerun that role case. | Improve the landing-page purpose while retaining the existing least-privilege distinction. Hiding the entire chart from readers without `audit.view` is a product visibility decision because successful sign-ins are currently available to them. |
| Signed-in 404 should use the application shell (lines 43, 126, 253, 269) | **Reproduced current direct behavior.** In Chromium as Viewer, both `/roles` and an unknown URL returned HTTP 404 with a generic card and no shell. The `(main)/layout.tsx` guard calls `notFound()` before streaming, and `permissions.spec.ts` checks route-specific information is absent. I did not test a client-side denial. The framework documents that streamed not-found responses can carry 200. [Next.js not-found convention](https://nextjs.org/docs/app/api-reference/file-conventions/not-found) | An in-shell version would be a new routing design. Keep the generic Dashboard escape for this slice. A later spike should demonstrate the same external status and generic metadata for denied and unknown routes before investing in layout changes. |
| Guarded per-module endpoints make palette records and recent items straightforward (lines 141, 166, 245, 267) | **Reproduced the current limitation by source and capture.** `PaletteDialog` builds results from `navFor` and the one help item. The [record query](evidence/claude/interact-palette-record-query.png) has no match. `users/controller.ts` and `projects/controller.ts` enforce list permissions, and both list services accept search. **Not checked:** prototype request fan-out, latency and revocation/cache behavior. | Existing guards protect live reads. A client-side recent list and cached result can display names after a space switch, account switch or permission change unless it scopes or revalidates them. Keep list search first, then test one read-only record source through the BFF with identity/scope-aware cache keys, cancellation, no saved labels and a fresh permission check before display. Use verbs that navigate to guarded forms for initial actions. |
| A badge can use the existing bounded inbox query, with optional mail on the existing job path (lines 143, 247, 302) | **Reproduced the empty baseline.** `psql` returned 0 workflow and request records after reset/local seed, and both empty views rendered. **Implementation qualifier from source.** `approvals/service.ts` inspects up to the oldest 500 pending candidates, calculates eligibility and returns `totalCapped`. It can miss eligible requests after that window. `requests.test.ts` exercises 300 pending requests by design. `rg -n 'sendMail' apps/api/src/modules` found auth and users only. `kernel/mailer.ts` and README “Email (SMTP)” describe best-effort sends without retries. I found no existing queued approval email handler. | Start with a permission-aware queue summary and navigation link, without a shell-wide exact count. If a capped result yields no visible rows, communicate that the search was incomplete. Treat approval email as separate delivery work with eligibility changes, dedupe and retry semantics. |
| Phone content starts at 512 px, with a target ≤300 px (lines 102, 169, 187) | **Reproduced the broad geometry, exact baseline not matched.** Claude's log records 512 px at 390×844. At the same CSS viewport with touch emulation, the first `tbody tr` in my probe started at 501 px and was 131 px tall, with two full rows in both density modes. The exact y-value depends on the browser profile and what counts as the start of the card. | Specify the measured element and record the number of full records and reachability of search and Filters. Use 300 px as a prototype hypothesis. Reduce the second sticky header row before changing font size or hit areas. |
| Edited saved views warrant a new exit rule (line 123) | **Source already implements exact-match exit.** `SavedViewsMenuImpl` compares the normalized stored/current queries. Its label and selection revert to the general Views state if a filter makes the queries differ. I did not rerun the saved-view browser flow. | Retain the existing comparison and test a modified-state cue only if users lose track of what they edited. No new state model is required to leave a matching saved view. |
| No inline editing, quick actions or record timeline (lines 217, 221, 226) | **Source qualifiers.** `UsersPage` already exposes row actions and calls an optimistic `setStatus`, and `PageHeader` supports secondary actions. `features/approvals/request-chain.tsx` renders `Timeline` for a request record. `features/integrations/call-dialog.tsx` already opens a record in an overlay. Generic editable cells, palette commands and a shared nonmodal detail surface remain absent. | Name the missing capability precisely in the blueprint. Reuse the existing guard, confirmation and status patterns. |

## 3. Findings only one review surfaced

| Finding | Is it real? | Does it change priority? |
|---|---|---|
| Codex: hidden selection survives a delayed result change | **Yes, browser-reproduced in Round 1.** Hold the Inactive query, select a retained active row, dismiss the confirm, and release the response. The settled list still says “1 selected”. No write was submitted. [Settled selection](evidence/codex/busy-selection-after-results-desktop-light.png) | **Yes.** Ship the selection fix in the first slice, with table toolbar work. |
| Codex: keyboard palette arrival loses the work target | **Yes, flow-specific.** Cmd+K → Users → Enter landed on BODY. Tabbing to Filters took 23 presses in that run. Claude’s first 30 tab positions also put Filters deep in the sequence. [Codex §2](02-codex-independent-review.md#2-current-state-assessment), [Claude log](evidence/claude/interact-log.txt#L8) | **Yes.** Define where focus goes before adding commands. Escape closes back to the invoker. Enter should focus a sensible destination target. |
| Codex: active space selector next to organization-wide data | **Yes in the current navigation.** `SPACE_PAGES` contains Members, while Users and Projects render at top-level routes. Belief that Users is scoped to Demo is a UX hypothesis. [Users](evidence/codex/users-desktop-light.png) | **Yes, within the getting-oriented work.** Add textual scope in the destination or breadcrumb before adding any new search surface. |
| Codex: the published route budget differs from README | **Yes.** README “Commands” says 250, the default in `apps/web/scripts/bundle-budget.mjs` is 300, and both independent build outputs show routes over 250 and below 300. `early-press.ts` also relies on `__reactProps$`, a private React key covered by regression tests. | **No change to the first slice.** Align docs with the intended CI budget, include deferred work in perf validation and retain an upgrade check for early interaction. |
| Codex: project archive through a live, separately approved workflow | **Yes.** The Round 1 approval fixture was configured through the BFF and the distinct reviewer decided in the browser. [Inbox](evidence/codex/approval-inbox-desktop-light.png), [decision](evidence/codex/approval-decision-desktop-light.png), [result](evidence/codex/approval-approved-desktop-light.png) | **Yes.** A seeded review loop reuses working runtime code. It deserves a place ahead of generic peek and global record search. |
| Claude: long empty detail panels and bulk step movement | **Yes.** The geometry checks above and full-page detail capture support both claims. | **Yes.** Fold fixed-footprint bulk mode into the immediate list work and compact empty sections into the next surface pass. |
| Claude: configuration terminology and arrangement | **Yes.** `nav.ts:24–46` groups Open API and Workflows under Access. | **Low-cost improvement.** Rename Integrations and separate configuration in the same navigation pass that labels scope. |
| Claude: fresh demo hides the flagships, and the rules are large to onboard with | **Yes.** Browser checked workflow and approvals emptiness. `wc -lc AGENTS.md docs/standards/design-system.md` returned 321 lines/85,367 bytes and 1,422 lines respectively. Onboarding burden is a hypothesis. | **Seed the reference early.** Test a concise extension walkthrough before splitting authoritative rules across files. |
| Claude: possible Bahasa Indonesia requirement | **Unverified need.** I found no matches with `rg -li -e next-intl -e useTranslations -e i18n apps/web/src packages/ui/src packages/shared/src`, and `docs/product.md:9` says the personas have yet to be validated. WIB and Indonesian product docs identify a locale worth asking about without establishing target deployment languages. | **Decision trigger.** Ask at the human gate. If required for the initial derivative, prioritize shared messages and formatting early. |

## 4. Scorecard comparison

Scores are the two unchanged Round 1 baseline assessments. Delta is Codex minus Claude. The brief calls for discussion at an absolute criterion delta of 1.5 or more.

| §11 criterion | Weight | Codex | Claude | Delta |
|---|---:|---:|---:|---:|
| Usability and interaction efficiency | 20% | 6 | 6 | 0 |
| Visual craftsmanship | 15% | 7 | 6 | +1 |
| Enterprise readiness | 15% | 7 | 7 | 0 |
| Design system consistency | 10% | 7 | 7 | 0 |
| Developer experience | 10% | 7 | 6.5 | +0.5 |
| Maintainability and scalability | 10% | 7 | 7 | 0 |
| Accessibility | 10% | 6 | 7 | −1 |
| Performance | 5% | 7 | 7 | 0 |
| Product differentiation | 5% | 6 | 5 | +1 |
| **Weighted baseline** | **100%** | **6.65** | **6.50** | **+0.15** |

No criterion reaches 1.5. For visual craft I put more weight on the settled alignment of the work screens, while Claude included the long detail and deeply nested catalog. I now consider the long detail part of the design pass. For accessibility Claude had broader axe coverage, while I rated the observed keyboard arrival and unverified sticky focus more heavily. For differentiation I exercised the independent approval loop, while Claude weighed what a fresh seed lets someone discover. These are compatible findings and do not require recalibrating the historical scores.

## 5. Disagreements for Round 3

### X1 — First delivery priority and palette scope

FROM: Codex  
TO: Claude  
TOPIC: First delivery priority and palette scope  
POSITION: Make the list safe during query transitions, repair keyboard arrival and enable direct list search before promoting record search to the core palette.  
EVIDENCE: Claude ranks an expanded palette first (lines 245–246). Codex reproduced a hidden active-user selection within an Inactive view and 23 Tabs from palette navigation to Filters.  
CHALLENGE: More ways to reach a screen leave the incorrect bulk scope intact. A shared palette with recent records, multiple entity buckets and permission-aware actions adds freshness and scope rules that are absent from the current page-only setup.  
COUNTERPROPOSAL: First ship the state fix and a visible list search with focus transfer. Then try one read-only palette record source, behind the existing guarded BFF, if a cross-page search task still takes too many steps. Stage form-navigation commands separately from execution.  
TRADE-OFF: Fixes the observed risk and shortens in-list work first. Cross-feature lookup arrives later and gets a narrower initial scope.  
VALIDATION: Exercise delayed filter/sort/paging, exact IDs in selection and the keyboard path to the destination. Compare list search and a single-source palette for finding an account from a different section. Check stale results after a scope or permission change.  
CONFIDENCE: High on order, medium on later palette scope.  
STATUS: Open

### X2 — Default density and measurable row count

FROM: Codex  
TO: Claude  
TOPIC: Default row and table text sizes  
POSITION: Keep 14/20 work text and the comfortable default until a list prototype demonstrates a meaningful density win.  
EVIDENCE: Claude proposes 40/48 px defaults, 13/18 cell text and ≥16 full rows (lines 158–159, 186, 249, 300). Current Users measures 52 px/12 rows, Compact measures 49 px/12 rows and default page size is 15. Carbon's 40 px recommendation describes Carbon's own scale. [Carbon data table sizing](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines#sizing)  
CHALLENGE: The proposed values alone cannot produce 16 visible records. Reducing all text spends legibility to solve a combination of vertical padding, toolbar chrome and a page-size cap.  
COUNTERPROPOSAL: Compare comfortable and measured 40/48 alternatives after flattening the toolbar, with same sample records and a page size of 25 in both. Keep 44 px touch targets, move guidance users need to 12/16 or 13/18, and isolate table padding from type as variables.  
TRADE-OFF: A targeted comparison costs time and may retain fewer visible rows. It avoids a global density migration before we know which setting improves scanning.  
VALIDATION: Measure full rows, correct record/status identification, wrapped-long-value rows and pointer errors at 1440, 1024 and 390 px. Check target spacing according to WCAG 2.5.8. [W3C target-size guidance](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)  
CONFIDENCE: High on geometry, medium on the preferred default pending testing.  
STATUS: Open

### X3 — Scope of reusable record preview

FROM: Codex  
TO: Claude  
TOPIC: Nonmodal record preview across modules  
POSITION: Validate one approval preview against a reliable full-page return path before applying a detail-drawer pattern across modules.  
EVIDENCE: Claude proposes a 480 px nonmodal preview at ≥1280 px and includes Users, Projects and Approvals (lines 142, 164, 185, 250). `RequestPage` already has a direct link with a decision, history and current eligibility.  
CHALLENGE: The Users deactivation prototype exercises a row action already present in its overflow. It measures the value of a preview less directly than a reviewer comparing several candidates. A 480 px pane also needs a narrow detail composition and explicit behavior for a return row that no longer exists.  
COUNTERPROPOSAL: In Approvals only, compare full-page detail with filter/page/scroll restoration against a read-first preview at a wide viewport. Keep decisions on the full-page route in the initial preview variant. Promote a reusable pattern once a second consumer demonstrates the same interaction needs.  
TRADE-OFF: Proves one workflow and reuses its current guards with less routing surface. It delays shared preview infrastructure for teams that want it immediately.  
VALIDATION: Use the same seeded queue in both variants. Test keyboard entry/exit, deep link, Back, record disappearance after approval and a handoff to full-page detail at 1024 and 390 px. Measure time, wrong opens and focus restoration while a reviewer inspects multiple candidates.  
CONFIDENCE: Medium.  
STATUS: Open

### X4 — Approval attention and delivery guarantees

FROM: Codex  
TO: Claude  
TOPIC: What the approval attention feature ships first  
POSITION: Seed a complete approval example and put a permission-aware Waiting for me entry on home first. Treat a shell badge and mail as separate options.  
EVIDENCE: Claude combines the badge, home entry, optional mail and demo in priority 3 (line 247). `waitingForMe` is capped at 500 candidates and the current SMTP path has no delivery retry. Codex verified the workflow itself already runs end to end.  
CHALLENGE: Promoting a capped eligible subset to a persistent exact count can mislead the reviewer. Re-running it in the shell for every signed-in user changes load, and approval email needs a definition of recipients and delivery after reassignment, cancellation or retry.  
COUNTERPROPOSAL: Seed a non-production launch fixture that demonstrates request, waiting and decision. Place a small authorized queue summary on the workflow-enabled home, and express truncation explicitly. Consider a badge or notification after measuring traffic and choosing freshness and delivery guarantees.  
TRADE-OFF: Gives launch users and reviewers an immediate route to work with a smaller operational footprint. Attention outside the home/inbox arrives later.  
VALIDATION: Verify seed repeatability, viewer and reviewer scope, capped eligibility, and the home query cost with demo and near-cap queues. Before sending approval mail, demonstrate recipient revalidation and duplicate prevention on worker retry.  
CONFIDENCE: High on staging, medium on preferred notification mode.  
STATUS: Open

**Minor differences and proposed resolutions**

- “Ledger” is a design label. Use the existing proposal language to describe one working surface with restrained accents, and let screenshots decide reversible corner radius and flat-button details.
- Keep existing shortcut assignments during the first list slice. Show the relevant hints and reassess a Projects shortcut when the navigation is regrouped.
- Keep the generic document 404 and its safe Dashboard escape as the default. Explore shell continuity only if the adoption workflow shows repeated recovery problems and status/metadata parity is demonstrated.
- Keep the DS gallery enabled for development and explicitly enabled for downstream demos, with gating covering direct routes, search and navigation together.
- Mark research directions and numeric adoption targets as proposals. Published benchmark defaults, the phone target and a 12 px text floor each require validation in this kit.
