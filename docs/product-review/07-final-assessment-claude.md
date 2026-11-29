# 07 — Final quality assessment (Claude, Gate 7)

Role: Product & Experience Lead. Written without reading Codex's final assessment or messaging Codex. I changed no product or test file and made no commit.

## 1. What I assessed and how

| Item | Value |
|---|---|
| Commit | `d7b2729` on `FarhanRiuzaki/major`: 148 commits over `b940052`; `git diff --stat b940052 HEAD -- apps packages` → 221 files, +6,993 / −567 |
| Date | 2026-11-29. While I worked, the branch moved to `0b3b1c3`: two commits that change only 10 `*-linux.png` baselines, taken from CI run 46214907225 (`git diff --stat d7b2729 0b3b1c3`). Product code is identical; everything below was run on `d7b2729`. |
| Stack | My own `postgres:18` (127.0.0.1:55474); API on :4591; one production build (`NEXT_DIST_DIR=.next-e2e/claude-final`) served twice: :3591 with `DESIGN_SYSTEM_PAGES=true`, :3592 with it unset |
| Data | `db:reset` (migrate, system and demo seed) + `db:seed:local`. Result: 50 users, 20 projects, 1 space, 1 workflow, 3 approval requests (pending, approved, rejected), 0 connectors (`psql` counts) |
| Driver | Headless Chromium through the repo's Playwright 1.63.0, plus `@axe-core/playwright` 4.13.0 (tags wcag2a to 22aa). Scripts drive the real UI: the sign-in form, clicks, keys, `page.route` holds and failures |
| Roles, sizes, themes | Superadmin, Admin, Viewer; 1440×900, 1024×768, 390×844 (touch, `isMobile`); light and dark |
| Evidence | 93 screenshots in `evidence/final/claude/`; logs and JSON in `evidence/final/claude/logs/` |
| Not available | Screen reader, WebKit/Safari, real devices, real operators, field or lab Web Vitals |

Commands run:

| Command | Result |
|---|---|
| `bun run check` on a clean detached tree at `d7b2729` | exit 0: ui 1102, shared 64, web 524 passed; API 796 pass, 0 fail (`logs/check-clean.log`) |
| `bun run check` in this worktree, with untracked `docs/product-review/` present | **exit 1**: lint reports 44 errors, all in evidence scripts under `docs/product-review/evidence/` (`*.cjs`, `*.spec.ts`, `*.mts`), mine included (`logs/check-worktree.log`). No error is in product code. See condition C3. |
| `NEXT_DIST_DIR=.next-e2e/claude-final bun run budget` | 39 routes pass; first-load 191.2 to 275.6 KiB against the 300 limit. Round 1: 190.5 to 270.9 kB (`logs/budget.log`) |
| Full e2e, three projects, my own database and ports (`bun run e2e`) | exit 0: **823 passed, 0 failed, 170 skipped**, 32.0 min (desktop 452/41, tablet 140/80, mobile 231/49), while my other scripts ran alongside. The implementer's run on the same head: 823/0/170 (`evidence/impl/W2-9/merge/e2e-full.log`) (`logs/e2e-full.log`) |
| Survey: 10 routes × 5 size/theme pairs with axe and metrics; 3 role homes | `logs/survey.json` |
| Workflow scripts (`flows1`, `flows1b`, `flows2`, `flows3`, `space`, `misc`) | `logs/*.json` and the console lines quoted below |
| Back-crash repro on `b940052`, `bd8a3e6`, `6bcbafa`, `d7b2729`, inside each commit's own e2e harness | `logs/bisect-summary*.txt` |

## 2. Workflows walked end to end

Each line is a scripted run against the live stack. MEASURED: the script read it from the DOM or the network. EXPERT: my reading of the screenshot.

| Workflow | Result | Evidence |
|---|---|---|
| Find a user through the list (desktop) | `G U`; the search box is visible at rest, 3 Tabs from the h1. Typing "citra" gives 5 rows; a row opens the user. No key focuses the search: `/`, `s` and `f` leave focus on the h1 (MEASURED). | `users-desktop-light.png`, `flow-find-list-desktop.png`, `misc` output |
| **Back from that user to the searched list** | **The page crashes** to "Couldn't show this page", with no shell (React #185, maximum update depth). 10 of 10 runs, desktop and phone, typed or loaded `?q=`. It happens once the user stays on either page ≥ 400 ms; with 0 ms it passes. Users with `role=` or `status=`, Projects, Roles and Approvals with `q` are fine. "Try again" recovers. **Present on the baseline `b940052` too**, and on `bd8a3e6` and `6bcbafa`. See D1. | `defect-back-crash-users-q-citra.png`, `defect-back-{goto,typed}-q-desktop.png`, `defect-back-typed-q-phone.png`, `logs/bisect-summary.txt` |
| Find a user through the palette | Not possible: the palette has no records. "citra" returns one false match, "Integrations / Call log". Actions exist: "create" → Create project, Create user. Enter on Create user lands with focus on the h1 "New user". `aria-activedescendant` is set on open (was null). | `flow-palette-record-query.png`, `flow-palette-create.png` |
| Select and bulk-deactivate, with a 3 s response | The table header stays at y 273 before and after selection (Round 1: a 48 px shift). During the hold the submit is busy and keeps focus ("BUTTON Deactivate users"; was BODY). Done in 3.6 s with the toast "2 updated, 0 skipped"; focus goes to "Select all 4 on this page". | `flow-bulk-selected.png`, `flow-bulk-pending.png`, `flow-bulk-done.png` |
| Create a user, failed then valid | The taken username gives the inline alert "Another user already has this username or email. Use different ones."; focus stays on Create user. Valid: lands on "Rina Kusuma", toast "Created Rina Kusuma.", focus on the h1. | `flow-create-user-failed.png`, `flow-create-user-done.png` |
| Create a project: taken name, server 500, then valid | Duplicate: field error plus summary, focus on the field. 500: the alert "Something went wrong on our side.", the value "Kenari" kept, focus on the button. Valid: toast "Created Kenari." | `flow-create-project-duplicate.png`, `flow-create-project-500.png` |
| Approve, desktop (Admin): Home → queue → request, failed submit, then success | Home's first panel is "Waiting for me 1", with "Open Waiting for me" and a Review link (my script then opened the queue by URL). The queue lists Borobudur. A 409 on Approve: the alert is in view, focus stays on Approve, the note is kept. Success: toast "Approval given.", back on the queue with focus on the h1. Home then reads "Nothing waits for your decision." | `flow-approve-desktop-1…5-*.png` |
| Maker on desktop, approver on phone | Superadmin sets Apollo to Archived: toast "Sent Apollo for approval to archive." Admin on the 390 px phone: Home → queue → request. Approve sits at y 772 of 844 on the first screen. The failed submit keeps the alert in view, focus and note; success returns to the queue. | `flow-archive-requested.png`, `flow-approve-phone-1…5-*.png`, `approval-request-phone-viewport.png` |
| Empty and capped states (Admin, desktop and phone) | Empty: "Nothing waits for your decision." on Home and queue. With 501 extra requests: "More requests may be waiting for you." on both, with narrowing links. | `state-empty-*.png`, `state-capped-*.png` |
| Switch space and read scope | The switcher lists both spaces with their roles. Picking the new space opens its Members page, labelled "Space: Finance operations and reconciliation". Users reads "Organization-wide". Same on the phone through the drawer. | `flow-space-switcher.png`, `flow-space-switched-{desktop,phone}.png` |
| Navigation and rail | Groups: Main, Space, Access, Configuration (Workflows, Integrations), Audit, Personal. The 64 px rail at 1024; the drawer at 390 (axe 0). At 1440×900 "Profile" sits below the fold of the sidebar (Superadmin). | `nav-rail-1024.png`, `nav-drawer-390.png`, `users-desktop-light.png` |
| Catalog switch | On: "Design system" in every role's sidebar, Viewer included. Off (:3592): no nav item; `/ds/forms` answers 404 "Page not found"; the palette finds nothing for "Design". | `home-viewer-desktop-light.png`, `flow-ds-off.png` |
| Compact density | Users and Activity rows 52 → 44 px: 14 rows in view at 1440×900 instead of 12. Roles rows 36 px. axe 0. | `compact-users-desktop.png`, `compact-audit-activity-desktop.png` |
| Denied page, document load (Viewer → `/roles`) | 404, a bare card with no shell nav; an unknown path is also 404. Unchanged from Round 1; O12 records that the two are distinguishable at header level. | `flow-viewer-denied.png` |
| List error mid-paging | Search, Views and Columns stay; "Couldn't load users" with Try again; the pagination bar is hidden. | `flow-list-error.png` |

axe: 47 runs (40 survey pages, 3 role homes, 3 Compact pages, the phone drawer). 0 violations everywhere, with one exception. User detail at 1440 (18 light, 6 dark) and `/ds` (6) showed contrast nodes in the survey, which navigates in one tab. Re-run on a fresh load, at +0 and +2.5 s, they show **0**. I treat them as a sample taken during the route fade, my artifact, not a defect (`axedetail` output).

## 3. Round 1 priorities and findings, re-checked

| # | Round 1 item | Status now | Evidence |
|---|---|---|---|
| 1 | Palette with Recent, Actions, Records | **Partly.** Actions (navigate-only, permission-filtered) and arrival focus are there; no records, no recent (D2 scope). | `flow-palette-*.png` |
| 2 | List toolbar: visible search, filter count, bulk bar in place, error keeps the toolbar | **Fixed.** Search visible; "Filters, 1 applied"; header y 273 → 273; error keeps the toolbar. Not addressed: the open Filters panel still covers Last sign-in and Created (table width 1058 px before and after). | `users-desktop-light.png`, `flow-filters-open.png`, `flow-list-error.png` |
| 3 | Approvals attention loop and demo data | **Partly.** "Waiting for me" with a count on Home (Admin) and the three-state truth (empty, one, capped) on Home and queue; 1 workflow and 3 requests seeded. No count in the sidebar; no mail (`grep -rln sendMail apps/api/src/modules` → auth and users only); 0 connectors seeded. | `home-admin-desktop-light.png`, `state-*.png` |
| 4 | Flatten surfaces; collapse empty sections | **Partly, by ruling O17.** Empty sections are one line; User detail at 1440 is 1,373 px (1,963). Tray → card kept kit-wide. | `userDetail-desktop-light.png` |
| 5 | Density 40/48, 13/18 cells, 12 px minimum | **Partly, by ruling O2.** No HTML text under 12 px on 10 routes (font-size histograms in `survey.json`). The only 11 px nodes are on Home, and at 1440 they are SVG chart ticks; at 1024 and 390 I did not inspect them. Comfortable stays 52 px, 12 rows at 1440×900. Compact now renders 44/36. | `survey.json`, `compact-*.png` |
| 6 | Record peek | **Not addressed** (not authorized; wave 3 needs E1/E3, O2). | — |
| 7 | Nav regroup, hide catalog from end users, Integrations, Projects shortcut | **Partly.** Configuration group and the Integrations label, as narrowed by O13. The catalog is one deployment switch, not per role: with it on, a Viewer still sees it. Projects still has no shortcut (`nav.ts:33` `shortcut: ""`). | `home-viewer-desktop-light.png`, `nav.ts` |
| 8 | Role-aware home | **Partly.** Approvers get "Waiting for me" first. A Viewer still gets sign-in charts, "In this period" and recent activity only. | `home-viewer-desktop-light.png` |
| 9 | Denied page inside the shell | **Not addressed.** Bare 404 card, no navigation. | `flow-viewer-denied.png` |
| 10 | Phone list header (first record y ≤ 300) | **Partly.** First Users card at y 376 (512 in Round 1); Projects at 354. | `survey.json` `users-phone-light` |
| — | 11 px helper text | **Fixed** (W2-4). | as row 5 |
| — | Sidebar clips "Profile" at 1440×900 | **Not addressed.** | `users-desktop-light.png` |
| — | Space switcher prints a truncated role list | **Not addressed** ("Space admin, Maker, …"; Admin sees "Not a member"). | `home-admin-desktop-light.png` |
| — | Two component sources (affectUI 73, `ds`) | **Unchanged.** `ls packages/ui/src/affect/*.tsx` → 73; `ds` 94 `.tsx`. | — |
| — | `AGENTS.md` weight | **Made slightly worse:** 85,367 → 87,013 bytes. The design-system standard is 133,472 bytes. | `wc -c` |
| — | 2.4.11 under sticky bars (unverified in Round 1) | **Fixed and measured** (W2-9 P6; `wave1-a11y.spec.ts` with an empty ledger passes). | e2e |
| — | i18n | **Ruled out for launch** (O1). | — |

## 4. Defects found in this assessment

| ID | Defect | Reproduction | Severity | Introduced by | Blocks acceptance? |
|---|---|---|---|---|---|
| D1 | Back from a user's page to a text-searched Users list crashes the whole page (React #185, maximum update depth), shell included | Superadmin, 1440×900 or 390×844: `/users?q=citra` (or type it), wait ≥ 0.4 s, open the first row, wait ≥ 0.4 s, browser Back → "Couldn't show this page". 10/10 (`back4`); probe red on `b940052`, `bd8a3e6`, `6bcbafa` and `d7b2729`. Root cause not traced. | **High.** It sits on the find-a-user path W1-4 made the main one; it loses the shell; Try again recovers | Baseline: not a unit. Missed by both Round 1 audits and by the 823-test suite, whose steps don't dwell before Back. | **Yes, as condition C1**: it is cheap to reproduce and pin, and it breaks the flagship list's main loop |
| D2 | Palette "citra" matches "Integrations / Call log" | Open the palette, type "citra" | Low (false positive in a page search) | Not traced | No |
| D3 | `bun run check` fails when `docs/product-review/` is present in the worktree: lint scans the untracked evidence scripts | `bun run check` in this worktree → 44 lint errors, all under `docs/product-review/evidence/` | Medium for the O5 decision: committing the folder as-is turns CI red | The review process (evidence scripts), not product | **Yes, as condition C3** if the folder is committed |
| D4 | Toast copy after a bulk deactivate: "2 updated, 0 skipped" | Bulk-deactivate two users | Low: the verb doesn't say what happened ("deactivated") | Not traced | No |

No regression introduced by a unit was found in what I walked. D1 is older than every unit.

## 5. Scorecard

Baseline, as revised in Round 2: usability 6, visual 6, enterprise 7, design-system consistency 7, developer experience 6.5, maintainability 7, accessibility 6.5, performance 7, differentiation 5.5 → **6.48**.

| Criterion | Weight | R1 | Now | Basis | Evidence |
|---|---:|---:|---:|---|---|
| Usability and interaction efficiency | 20% | 6 | **7** | MEASURED + EXPERT REVIEW; human task time UNVERIFIED | **For:** visible list search; bulk bar without the 48 px shift; busy submit keeps focus; error keeps the toolbar; a request is reachable from Home's "Waiting for me" panel and decided on desktop and phone; failed submits keep input and focus; User detail −590 px; phone first record −136 px. **Against:** D1 crash on search → open → Back; no records or recent in the palette; no peek; 12 rows by default; Filters panel covers columns; no key focuses the search. Not 8: D1, and no human timing (O2). |
| Visual craftsmanship | 15% | 6 | **6.5** | MEASURED (font sizes) + EXPERT REVIEW | **For:** 12 px floor holds in HTML text on 10 routes; empty sections collapse to one line; the 10 dark captures match their light pairs. **Against:** tray → card kept everywhere (O17), comfortable 52 px rows, `/ds` still deep; sidebar footer clips Profile; truncated role list in the switcher. |
| Enterprise readiness | 15% | 7 | **7.5** | MEASURED (flows) + EXPERT REVIEW; real operators UNVERIFIED | **For:** a working maker-checker loop on first run (seeded workflow; a request made from a project edit, decided on a phone); three-state approval truth including the capped case; scope labels and switching; the catalog off by one switch. **Against:** no mail or sidebar count for approvers; no import; English only (O1); denied and unknown pages distinguishable (O12). |
| Design system consistency | 10% | 7 | **7** | EXPERT REVIEW + counts | Same patterns across the lists and forms I walked. 73 affectUI items still sit beside 94 `ds` components; one surface language kept by ruling. |
| Developer experience | 10% | 6.5 | **7** | MEASURED | **For:** a 21 KB extension walkthrough; approvals visible after the demo seed; the budget and README corrected (W2-8); my isolated stack ran on environment variables alone. **Against:** `AGENTS.md` 87 KB and the design-system standard 133 KB; full e2e is about 30 min on one worker; D3. |
| Maintainability and scalability | 10% | 7 | **7** | MEASURED | `bun run check` green on a clean tree; 46 specs (29 in Round 1), including a known-defect ledger pattern and regression specs per fixed defect; budget held. Against: timing-sensitive specs (no-flicker under load, O14); Linux baselines stale until CI (O10); 31-minute serial suite. |
| Accessibility | 10% | 6.5 | **7.5** | MEASURED (automated); screen reader, WebKit beyond one local run and real devices UNVERIFIED | **For:** W2-9 fixed the serious 2.4.11 case and six others, each with a spec that fails on base; axe 0 on 47 runs (after excluding my fade artifact); focus kept on busy and failed submits; `aria-activedescendant` set on open. **Against:** D1 throws the user out of the page; no AT run by anyone. Capped below 8 because the AT part is unverified. |
| Performance | 5% | 7 | **7** | MEASURED (bundle only); LCP/INP/CLS UNVERIFIED | 191.2 to 275.6 KiB on 39 routes, about the same as Round 1. No lab or field vitals. |
| Product differentiation | 5% | 5.5 | **6.5** | EXPERT REVIEW | The maker-checker flow now shows itself on first run and works on a phone; that is uncommon in starter kits. The rest of the visible UI still reads as a well-made admin kit. |

Weighted total now: 0.20×7 + 0.15×6.5 + 0.15×7.5 + 0.10×7 + 0.10×7 + 0.10×7 + 0.10×7.5 + 0.05×7 + 0.05×6.5 = 1.400 + 0.975 + 1.125 + 0.700 + 0.700 + 0.700 + 0.750 + 0.350 + 0.325 = **7.03 / 10** (Round 1: **6.48**; Round 1 target **7.83** was a target, not a result).

Where the 0.55 comes from: usability (+0.20), enterprise readiness (+0.075), visual (+0.075), accessibility (+0.10), developer experience (+0.05), differentiation (+0.05). No criterion reaches 8: none has the human, AT or field validation an 8 would need.

## 6. Plain answers

**"Enterprise power, consumer simplicity, developer velocity", or a tidy admin kit with good tests?** Still the second, now with one real workflow:
- **Enterprise power** is real and was before: RBAC with rank rules, spaces with row level security, maker-checker, audit. This initiative made the approval loop visible and usable on first run and on a phone.
- **Consumer simplicity** is not there yet. Finding a person needs the right page first (the palette doesn't know people), the main loop crashes on Back (D1), and density is the 2018 comfortable default.
- **Developer velocity** improved through the walkthrough and the seeded demo, but the rulebook a newcomer must absorb grew to 220 KB across `AGENTS.md` and the design-system standard.

**What a first-day Gen Z user would still stumble on:**
1. Typing a colleague's name into "Go to a page or task" and getting "Integrations / Call log".
2. Search, open, Back, and the whole app showing "Couldn't show this page" (D1).
3. A toolbar button that just says "Off" (its name, "Auto-refresh interval", exists only for screen readers).
4. "Space admin, Maker, Checker, V…" under the space name; an Admin's switcher saying "Not a member".
5. The vertical "Filters" tab on the right edge at 1440, whose panel then covers two columns.

**What an operator would still curse all day:**
- 12 rows per screen unless they find Compact in the account menu.
- Every record is a full page, and every return is Back, which crashes after a search (D1).
- No key to jump to the list search (3 Tabs from the heading).
- No count beside "Waiting for me" in the sidebar, and no mail: they learn of a request only by opening Home.
- "Profile" scrolled out of the sidebar at 1440×900.

**What a downstream developer would still work out alone:**
- Whether a screen uses `ds` or one of the 73 affectUI items.
- How to read 87 KB of rules for a one-module change (the walkthrough helps).
- Why darwin baselines pass locally while Linux ones need a CI artifact (O10).
- How to keep `bun run check` green when the team commits review evidence (D3).
- That the suite takes about 30 minutes serially.

## 7. Recommendation for Gate 7

**ACCEPT WITH CONDITIONS.** The authorized scope was delivered and measured: wave 1 and W2-1, 2, 4, 6, 7, 8 and 9. My workflows ran end to end in three sizes, two themes and three roles. The flaws that stay are either older than the initiative or deferred by explicit rulings.

| # | Condition | How to check |
|---|---|---|
| C1 | Fix D1 and pin it | A spec that types a Users search, waits 1 s, opens a row, waits 1 s and goes Back, and then sees the list and the shell. It must fail on `d7b2729` and pass on the fix, on desktop and mobile. |
| C2 | Linux baselines only from CI artifacts before the first push (O10) | `0b3b1c3` merged 10 Linux baselines from CI run 46214907225. I did not see that run. Check: the CI run on the pushed head is green. |
| C3 | Keep `bun run check` green with whatever part of `docs/product-review/` is committed | `bun run check` exits 0 in a worktree that holds the committed folder (exclude it from lint, or commit no scripts). |
| C4 | The unstable test named in the brief is fixed or classified with a log before declaring done | A full e2e on the final head with every failure classified (O16). |

**Three things I would do next if the initiative continued:**
1. **Records and recent items in the palette**, through the existing guarded list endpoints. This is the largest remaining usability gap I measured: people are unfindable from anywhere but their list.
2. **One real validation session:** a VoiceOver pass with the W2-7 script (production build) plus two operators on the E1–E3 protocol. It is the only way any criterion earns an 8, and it unblocks wave 3, the peek panel and density.
3. **Approver attention beyond Home:** a sidebar count on "Waiting for me" and optional mail to approvers through pg-boss and `sendMail`.

## 8. Not verified

- Screen-reader speech.
- WebKit/Safari, real phones and touch accuracy.
- Field or lab LCP, INP and CLS.
- Operators' task times.
- Data beyond the demo seed (50 users, 212 activity rows).
- The root cause of D1.
- Codex's assessment: not read, by rule.
