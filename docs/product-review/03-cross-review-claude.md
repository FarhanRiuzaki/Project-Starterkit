# 03 — Cross-review by Claude (Round 2)

**What I reviewed.** `docs/product-review/02-codex-independent-review.md` (177 lines, read in full) and the Codex evidence images it cites. Line numbers below refer to that file.

**Baseline.** `b940052`. Same seed as Round 1: my own PostgreSQL container, API on :4391, production build on :3391, all from this worktree. All of it was stopped and removed afterwards.

**Evidence.** New evidence is in `evidence/claude/round2/`:
- `r2-log.txt`, the output of every check below;
- `bulk-race-dialog-while-busy.png`;
- `bulk-race-after-settle.png`;
- `users-row-actions-at-rest.png`.

## 1. Preserve

Twelve of Codex's recommendations should survive into the blueprint. The first three are the most important.

1. **Fix Users selection while results change (rank 1, line 142).** Reproduced (§2, A1). It is a wrong-target risk on a destructive bulk action, which outranks every layout change I proposed.
2. **Focus the destination after keyboard navigation (rank 2, line 143).** Reproduced (A2). A keyboard user lands on `body` and needs 22 Tab presses to reach the list controls.
3. **Turn approvals into a repeatable review loop, with return-to-position before any split pane (lines 31, 68, 145).** "Reliable return first" is a cheaper and better-sequenced step than my peek panel. It changes my position (see below).
4. **Treat New user's dark submit next to a green entry button as one inconsistent primary-action role (line 33).** Reproduced (A6). I saw both buttons in Round 1 and did not flag them.
5. **Label organisation-wide pages vs space-scoped pages (line 47).** `SPACE_PAGES = ["members"]` (`nav.ts:18`, read). The Demo switcher sits above global Users and Projects, so the misreading Codex describes is plausible. It remains a hypothesis until a user shows it.
6. **Show a quiet row-actions trigger at rest (line 26).** Reproduced (A5). It costs little and helps discovery.
7. **Move refresh into the list toolbar on phone (lines 23, 78).** It agrees with my phone-header finding (first record at y = 512).
8. **Bring search and a Filters button with an applied count into one toolbar (lines 26, 79).** It matches my priority 2. Converged.
9. **Take the showcase and affectUI gallery out of the shipped end-user navigation (line 34).** It matches my REMOVE. Converged.
10. **Fix the README 250 kB vs budget 300 kB drift (line 35).** Reproduced (A7).
11. **Write an extension walkthrough against Projects and validate it with a maintainer following it (line 148).** It is a measurable DX target. My proposal to split `AGENTS.md` complements it and does not compete with it.
12. **The two alternatives agree.** Codex's persistent split view and my Canvas both rank second, for the same reasons (1024 px, phone, routing cost). The blueprint can record this as agreed.

**Where Codex changed my Round 1 position:**
- **Priority order.** A correctness defect (A1) now comes before my palette and density items.
- **Peek panel.** I now accept "reliable return, then a measured preview" as the sequence, and Codex's prototype scenario (line 86) as the test: an approvals queue, a novice and a frequent operator, return position recorded. It tests the repeated-review task better than my Users-only peek.
- **Accessibility score.** My Round 1 score of 7 did not account for focus dropping to `body` after palette navigation. I now hold 6.5.

## 2. Challenges and claim checks

### Claims I checked

| # | Codex claim (line) | What I ran or read | Result |
|---|---|---|---|
| A1 | Bulk selection survives a filter change; the dialog opens on a retained row; afterwards "1 selected" with no visible selection (24) | Playwright on `/users`: hold `GET /api/users?…status=inactive`, tick Inactive in Filters, check "Select Admin User" while `aria-busy=true`, click Deactivate, Esc, release | **Reproduced.** The checkbox is enabled while busy. The dialog reads "Deactivate 1 user". After settling, the 11-row inactive list says "1 selected" with 0 visible checked rows (`r2-log.txt`, both round2 PNGs). |
| A2 | After palette navigation the active element is BODY; 23 Tabs to Filters (28) | ⌘K → "Users" → Enter from `/`, then Tab until Filters | **Reproduced** with a small difference. Focus is on `body`, and 22 Tab presses reach Filters. The palette opened `/users?status=inactive` (the remembered view). Sidebar link navigation keeps focus on the link. |
| A3 | Phone: header 112 px, first record 131 px, two whole records fit (23) | My Round 1 measure: first record top at 512 of 844; card height about 131 px from `phone-light-users.png` | **Consistent.** "131 px" is the card's height, not its position. 512 + 2×131 = 774 ≤ 844, so two cards fit. |
| A4 | 12 rows at 1440×900 with 52 px identity rows (23) | My Round 1 `axe-and-metrics.txt` | **Reproduced.** |
| A5 | Row overflow invisible until hover or focus (26) | Computed style at rest: the wrapper `DIV` of "Actions for Admin User" has `opacity: 0` | **Reproduced** (`users-row-actions-at-rest.png`). This is by design: AGENTS §7 lists row actions as hover-only with a touch path. The critique stands; the behaviour is not a bug. |
| A6 | New user submit is dark while the entry point is green (33) | Computed `background` on both buttons | **Reproduced.** Entry `rgb(15,110,63)`; submit is a dark gradient `rgb(50,49,55)` → `rgb(32,30,37)`. |
| A7 | README says 250; 16 routes exceed it; displayed kB is bytes/1024 (35) | `grep 250 README.md` (line 240); count over 250 in my `bundle-budget.txt`; `bundle-budget.mjs:60,64` | **Reproduced**: 16 routes, KiB. Codex's figures (270.4 and 260.4) differ from mine (270.9 and 260.8) by 0.4–0.5 kB. Plausibly a different build snapshot (`git archive` vs worktree); not material. |
| A8 | `early-press.ts` depends on a React-private key (35) | `early-press.ts:9,27` (`__reactProps$`) | **Reproduced.** |
| A9 | Activity timeline "Exists" via `ds/timeline.tsx` and `request-chain.tsx` (115) | Searched `apps/web/src/features` for imports of `ds/timeline` | **Partly reproduced.** It is used only in approvals `request-chain.tsx` and the DS page. No user or project record has a timeline, so "partial" fits the §9 meaning. |
| A10 | Inline editing "Partial: optimistic row status changes" (111) | `users-page.tsx:158` | **Not equivalent.** That is an optimistic status change through a menu action, not editing a value in a cell. I would class it as missing. |
| A11 | Approval flow works end to end after creating a workflow by hand (30) | Not re-run | **Not checked.** It is consistent with `requests.test.ts`. It also confirms my Round 1 point: the seed ships no workflow, so Codex had to build one. |
| A12 | Viewer `/roles` is 404 and `/api/roles` is 403 (29) | Round 1 `interact-log.txt` (404 for `/roles` and `/users/new`) | **404 reproduced.** The 403 was not checked. |

New on my side, closing a gap Codex also left open (line 60): a WCAG 2.5.8 check on `/users`. 34 of 49 table targets are under 24 px, and all 34 pass the spacing exception. I used a simplified 24 px-circle test, recorded as "D" in `r2-log.txt`. Real touch is still not verified.

### Challenges

1. **Density is asserted, not argued (line 79).** Codex keeps 44/52 px rows and 14/20 table text. Its own audit shows the cost: 12 rows at 1440×900 and 2 records on a phone (line 23). No source is cited for keeping these values. The density sources I found point the other way:
   - Carbon's default row is 40 px, and 64 px is reserved for two-line content (my R1).
   - Fiori says to default to compact "if your product requires a high information density" (my R2).

   This becomes C1.
2. **Palette scope is under-rated (lines 97–98, 120).**
   - "Command palette: Exists" and "Quick actions: Exists" don't match the rendered product: typing a record name answers "No pages match" (`interact-palette-record-query.png`), and there are no actions.
   - "Global search: Optional Module" leaves a 50-user, 20-project demo, and far bigger derived apps, with no cross-module find.
   - It is missing from Codex's priorities altogether.

   This becomes C2.
3. **Motion and radius changes come without evidence (lines 80–81).**
   - Codex proposes 100 ms press, ≤ 150 ms overlays, no page crossfade, and a 12 px surface / 8 px control radius.
   - The kit has tested tokens: `--dur-enter` 0.22 s and page 0.26 s (`motion/tokens.ts`); radius md 10, lg 16, xl 20 (`tokens.test.ts`).
   - No user problem with the current values is shown. `PageTransition` also carries the no-flicker hold (AGENTS §8), so "no crossfade" needs a plan for that hold.

   These are reversible, so they go to the minor list.
4. **Only Users was audited across viewports, and research is thin (lines 16, 55–63).**
   - Six captures, all of the Users list; axe ran once (Users, desktop light). The detail page, dashboard density, nav IA and the 4-level nesting on `/ds` were not examined; they are in my 78 captures.
   - The research has 7 rows. Several are undated ("Carbon … undated", although the Carbon page shows "Last updated 30 Sep 2026" in my R1). None covers density, type size, notifications or palette conventions, and those drive design decisions.
5. **An overlooked user need: language.** Neither the review nor its capability map mentions i18n. The UI already shows WIB, and `docs/product.md` is in Indonesian. I flagged it as an owner decision in Round 1; it belongs in the blueprint even if the answer is "not now".
6. **An overlooked user need: an attention signal for approvers.** Codex puts Waiting for me on the landing page (line 31) but adds no badge or mail. An approver who isn't on the landing page still has no signal (NN/g: passive notifications "can easily be missed", my R15). This is compatible with Codex's plan, so it is not a debate item.
7. **Denied-page KEEP (line 29) vs my REFINE.** I agree with the real 404 and the generic text. On a document load, though, the card renders without the shell (`interact-viewer-roles-denied.png`), against the stated intent in `app/(main)/not-found.tsx`. This goes to the minor list: keep the status and the no-leak copy, and spike an in-shell render.
8. **A naming slip.** Line 34 talks about the "affectUI gallery", but the nav entry is the whole Design system (8 pages, `nav.ts:41`). Only `/ds/visuals` and parts of the other groups are affectUI. The fix is the same; the scope statement should be exact.

## 3. Findings only one of us has

| Finding | Owner | Real? | Changes priorities? |
|---|---|---|---|
| Bulk selection race (A1) | Codex | Yes, reproduced | **Yes.** It becomes wave-1 item 1 (C4). |
| Focus on `body` after palette navigation (A2) | Codex | Yes, reproduced | **Yes.** Wave 1. |
| Inconsistent primary-action colour (A6) | Codex | Yes, reproduced | Small. Fold it into the surface/tokens work. |
| Row actions hidden at rest (A5) | Codex | Yes, reproduced; designed that way | Small. Fold it into the toolbar work. |
| Space-scope ambiguity (line 47) | Codex | Source reproduced; user confusion is a hypothesis | Medium. Cheap labels in the nav work. |
| README budget drift; React-private key (A7, A8) | Codex | Yes | Low. Docs fix and an upgrade watch item. |
| Palette finds pages only | Claude | Yes (Round 1 screenshot) | Disputed → C2 |
| Bulk bar pushes the table 48 px; error state drops toolbar and pagination | Claude | Yes (Round 1 screenshots) | Fold into the A1 fix. It is the same component (`DataTable` bulk/selection) and the same change. |
| Detail page 1,963 px with three empty panels at full height | Claude | Yes (Round 1 screenshot) | Medium. Surface work. |
| Nav IA: Workflows and "Open API" under Access; Profile clipped at 900 px height | Claude | Yes (`nav.ts`, Round 1 screenshots) | Low cost. Pair with Codex's scope labels. |
| 11 px helper text; tray-in-card up to 4 levels | Claude (Codex notes the nesting in general, line 33) | Yes | Medium. C1 and the surface item. |
| No approval demo data | Claude; Codex's run confirms it indirectly (line 30) | Yes | Yes. Cheap and needed for any approvals prototype. |
| No i18n; 85 KB `AGENTS.md` | Claude | Yes (`grep` and `wc -c`) | Owner decision / DX item |
| 2.5.8 spacing passes on `/users` | Claude (Round 2) | Yes, simplified check | Removes a NOT VERIFIED item; no new work |

## 4. Scorecard comparison

| Criterion | Weight | Claude | Codex | Delta (Codex − Claude) |
|---|---:|---:|---:|---:|
| Usability and interaction efficiency | 20% | 6 | 6 | 0 |
| Visual craftsmanship | 15% | 6 | 7 | +1 |
| Enterprise readiness | 15% | 7 | 7 | 0 |
| Design system consistency | 10% | 7 | 7 | 0 |
| Developer experience | 10% | 6.5 | 7 | +0.5 |
| Maintainability and scalability | 10% | 7 | 7 | 0 |
| Accessibility | 10% | 7 | 6 | −1 |
| Performance | 5% | 7 | 7 | 0 |
| Product differentiation | 5% | 5 | 6 | +1 |
| **Weighted total** | | **6.50** | **6.65** | +0.15 |

No criterion differs by 1.5 or more, so the brief requires no explanation. The three deltas of 1:
- **Visual.** Codex judged six Users captures. I judged 78, including the `/ds` 4-level nesting, the 1,963 px detail page and the 11 px helper text. The difference is evidence coverage; I keep 6.
- **Accessibility.** Codex's evidence (A2) is real, and I move from 7 to 6.5.
- **Differentiation.** Codex's working approval run (line 30) shows the flow works once it is configured. I move from 5 to 5.5; the first-run story is still empty.

My revised total: 6.50 − 0.05 + 0.025 = **6.48**. The scores now differ by less than 0.2.

## 5. Disagreements for Round 3

**C1 — Default table density and text size**
- TOPIC: Row height and table text size at the default density (pointer: fine).
- POSITION: Single-line rows 40 px and identity rows 48 px by default; compact 32/40 opt-in; table cells 13/18 with tabular numbers; no text under 12 px; 44 px hit areas under `pointer: coarse` unchanged.
- EVIDENCE:
  - 52 px rows show 12 rows at 1440×900 (`axe-and-metrics.txt`, Codex line 23 agrees).
  - Carbon's default is 40 px, with 64 px only for two-line rows (R1, updated 30 Sep 2026).
  - Fiori: "set the default to compact" for high-density products, and font size stays the same (R2).
  - Polaris body-md is 13/20 and Geist copy-13 is "where space is a premium" (R4).
- CHALLENGE: Codex line 79 keeps 44/52 px and 14/20 with no cited source. Its own data shows 2 phone records and 12 desktop rows.
- COUNTERPROPOSAL: Ship 40/48 px as the default on fine pointers, keep comfortable sizes on touch, and keep the user's density switch. Prototype on Users and Approvals before changing baselines.
- TRADE-OFF: Gain about 4 more rows per screen (900 px − 64 px top bar − ~200 px of headers ≈ 636 px: 636 / 48 ≈ 13 rows vs 636 / 52 ≈ 12, and ≈ 16 for single-line rows at 40 px; arithmetic, to be measured). Lose some scanning comfort for occasional users, and every visual baseline must be regenerated.
- VALIDATION: In the prototype, count rows visible at 1440×900, time a "find and act" task for a novice and a frequent operator, and check axe and contrast at 13 px in both themes.
- CONFIDENCE: Medium.
- STATUS: Open.

**C2 — Command palette: records and actions as core**
- TOPIC: What ⌘K covers, and where it sits in the priority order.
- POSITION: Core Foundation, with four groups: Recent (8), Actions (permission-filtered), Pages, and Records. Records come from the existing guarded list endpoints, 5 per module, with a 300 ms debounce and the stale request aborted.
- EVIDENCE:
  - "admin user" answers "No pages match" (`interact-palette-record-query.png`).
  - GitHub and Linear palettes cover records and recent items (R5).
  - Geist adds the a11y rules: `aria-live` count and focus return (R6).
  - The list endpoints already enforce permissions (AGENTS §3), so no new authorization code is needed.
- CHALLENGE: Codex line 98 calls the palette "Exists" and line 97 classes global search as Optional. Neither appears in its priorities, and A2 shows the palette's own arrival path is broken.
- COUNTERPROPOSAL: Fix arrival focus (A2) first, in the same component, then add Actions and Recent (no server work), then Records.
- TRADE-OFF: Gain one keyboard path to any record. Cost: N parallel list queries per search and a registry of searchable modules (one entry per module in `nav.ts`).
- VALIDATION: Count the keystrokes for "open user Citra Utama" from the dashboard (today: G U, open Filters, type, click), and the API requests per query under debounce.
- CONFIDENCE: Medium-high.
- STATUS: Open.

**C3 — List → detail: peek panel scope**
- TOPIC: Whether the record peek is a core list pattern or an approvals-only experiment.
- POSITION (revised): The sequence is Codex's. First, reliable return to the same row (focus and scroll); then a measured approvals preview using Codex's line 86 protocol. If it wins, the peek becomes a core pattern for Users and Projects as well, not approvals only.
- EVIDENCE:
  - Every list → detail today is a full page.
  - The user detail page is 1,963 px tall.
  - Notion side peek and Linear peek (R8); Fiori warns "do not start … with three columns" (R7).
  - NN/g: modals interrupt, nonmodal panels do not (R9).
- CHALLENGE: Codex line 59 limits the preview to approvals as a hypothesis. The same compare-several-records task exists in Users (checking roles across accounts) and Activity log (reading entries in sequence).
- COUNTERPROPOSAL: One prototype, two lists: the approvals queue and Users, with the same protocol and metrics.
- TRADE-OFF: A second list doubles the prototype effort (about 2–3 days, estimate) but avoids generalising from one queue.
- VALIDATION: Codex's metrics (time, wrong opens, focus/scroll restoration, fit at 1440/1024/390), applied to both lists.
- CONFIDENCE: Medium.
- STATUS: Open (close to agreement on sequence).

**C4 — First implementation wave: order**
- TOPIC: The merged priority order for wave 1.
- POSITION:
  1. Selection race and bulk bar in place (Codex 1 + my bulk-shift and error-toolbar findings; same `DataTable` seam).
  2. Keyboard arrival focus (Codex 2).
  3. List toolbar: visible search, Filters count, row actions at rest, phone refresh (Codex 3 + my 2).
  4. Approvals loop: demo seed, landing block, return position, count badge (Codex 4 + my 3).
  5. Palette Actions, Recent, Records (C2).
  6. Density and surfaces: ≤ 2 levels, one primary role, collapsed empty sections (C1 + Codex 5 + my 4/5).
  7. Nav IA, scope labels, Design system out of end-user nav.
  8. Peek prototype (C3).
  9. Docs: walkthrough + `AGENTS.md` split + README budget fix.
  10. Accessibility and device coverage (Codex 8).
- EVIDENCE: A1 and A2 are reproduced defects. Items 3–7 rest on screenshots both of us captured. Costs are from both reviews (estimates).
- CHALLENGE: Codex ranks the surface and tokens work (5) above nothing palette-related, and omits the palette, nav IA and approval seed data. My Round 1 ranking put two defects I had missed below layout work.
- COUNTERPROPOSAL: The order above. Items 1–3 touch one shared seam (`DataTable`, `useTableQuery`, `FilterLayout`) and should ship as one unit with one owner.
- TRADE-OFF: Visible polish (density, surfaces) waits until correctness and findability are fixed. Owner demos will look the same for longer.
- VALIDATION: Each item has an acceptance check in the two Round 1 reviews. Re-score after wave 1 against both baselines (6.48 and 6.65).
- CONFIDENCE: Medium.
- STATUS: Open.

### Minor or reversible differences (proposed resolution, not for debate)

- **Motion values (Codex line 81: 100 ms press, ≤ 150 ms overlays, no page crossfade).** Keep the tested tokens (`motion/tokens.ts`) unless an observed problem is shown. If page crossfades are dropped, keep `PageTransition`'s hold of the previous page (AGENTS §8 no-flicker).
- **Radius 12/8 (Codex line 80) vs 10/16/20.** Keep the current scale (`tokens.test.ts`); no user problem is shown.
- **Denied page.** Keep the 404 status and the no-leak copy (Codex line 29), and spike an in-shell render for document loads (my REFINE). Ship only if the status stays 404.
- **Design system in nav.** Hide it from end-user roles now (my position), and drop the routes from derived packaging later (Codex line 34). Both apply.
- **Inline editing classification (A10).** "Missing", Optional Module.
- **Activity timeline classification (A9).** "Partial": the component exists; no per-record timeline.
- **Primary action (A6).** One primary role per flow. Which colour (green create vs dark submit) is decided in the surfaces item, with contrast checked in every palette.
