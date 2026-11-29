# 01 — Claude independent review (Round 1)

Role: Product & Experience Lead (brief §3). Written without reading Codex's review or the `major-upgrade` workspace.

## 1. Header

| Item | Value |
|---|---|
| Baseline commit | `b940052789792a3dbae56af41beb4d127f825a0f` (`git rev-parse HEAD`) |
| Branch | `FarhanRiuzaki/major` |
| `git status --short` at start | `?? docs/product-review/` (only the brief; no other change) |
| Date | 2026-11-28 (WIB) |
| Had | Headless Chromium via `@playwright/test` 1.63.0 and `@axe-core/playwright` 4.13.0 from the repo's own `node_modules`; web search and page fetch through two research subagents; source read access. |
| Did not have | Real devices, WebKit/Safari, a screen reader (VoiceOver/NVDA), real users, Figma access, Lighthouse/field CWV data, production deployment. |

How the app was run (all from this worktree, all stopped and removed afterwards): own PostgreSQL 18 container `starterkit-claude-review-pg` on 127.0.0.1:55391; API `bun src/index.ts` on :4391; production web build `next build` with `NEXT_DIST_DIR=.superpowers/claude-review-next` (gitignored path) served by `next start` on :3391. Configuration was passed through environment variables only; no env file was written. Database: `db:reset` (migrate + system + demo seed) and `db:seed:local`, giving 53 users, 200 activity rows, 20 projects, 0 workflows, 0 approval requests, 0 connectors (`psql` counts).

Evidence lives in `docs/product-review/evidence/claude/`:
- `{desktop,tablet,phone}-{light,dark}-<page>.png`: 78 screenshots, 1440×900, 1024×768, 390×844 (phone = iPhone 13 profile, touch). Dark covers dashboard, users, user detail, new user, activity, design system.
- `interact-*.png`: 20 interaction screenshots (palette, filters, bulk, form errors, error state, busy state, viewer denial, confirm dialog, phone drawer and filters).
- `interact-log.txt`: keyboard tab order, HTTP status of denied pages, phone measurements.
- `axe-and-metrics.txt`: axe results for 16 page/theme combinations and computed type and row metrics.
- `bundle-budget.txt`: first-load JS per route from `apps/web/scripts/bundle-budget.mjs` on my build.

## 2. Current state assessment

Each row: classification, finding, evidence. "Verified" means seen in the browser or measured by the named command; "source" means read in code only.

### Shell, navigation, IA

| Class | Finding | Evidence |
|---|---|---|
| KEEP | Shell: 248 px sidebar ≥1280, 64 px icon rail 768–1279, top bar + drawer on phone; no horizontal scroll seen at 390 px. Skip link is the first tab stop; every focus stop has a 2 px solid outline. | `desktop-light-users.png`, `tablet-light-users.png`, `interact-phone-drawer.png`; `interact-log.txt` tabs 1–30 |
| KEEP | Breadcrumb in the top bar names parents (`Users / Admin User`, `Users / New user`). | `desktop-light-user-detail.png`, `desktop-light-user-new.png` |
| REFINE | The command palette searches page names only. Typing "admin user" answers "No pages match"; "create" finds no action. No records, no actions, no recent items. | `interact-palette-record-query.png`, `interact-palette-open.png`; `apps/web/src/components/shell/palette-dialog.tsx` |
| REFINE | Sidebar groups mix purposes: "Access" holds Users, Roles, Permissions but also "Open API" (connectors) and "Workflows" (approval chains); the approvals inbox sits in "Main" while its configuration sits in "Access". "Open API" is the label of `/integrations` (connectors and call log), not an OpenAPI spec. | `apps/web/src/lib/shared/nav.ts:24-46`; `interact-workflows.png` |
| REFINE | Shortcut letters favour admin pages: Permissions takes `G P`, so Projects, the reference business module in "Main", has no shortcut. | `nav.ts:25,32`; `interact-palette-open.png` |
| REMOVE (from end-user nav) | "Design system" (8 developer catalog pages) is in every signed-in user's sidebar, Viewer included (`perm: null`). A derived HRIS or finance app would ship a component catalog to clerks. Keep the routes; gate them. | `nav.ts:41`; `interact-viewer-dashboard.png` |
| REFINE | At 1440×900 with a submenu open, the last nav item ("Profile") is clipped under the account footer; the nav needs scrolling to reach it. | `desktop-light-approvals.png`, `interact-workflows.png` |
| REFINE | The space switcher prints all the caller's space roles ("Space admin, Maker, Checker, V…"), truncated, in the most prominent sidebar slot. | `desktop-light-users.png`, `interact-phone-drawer.png` |
| REDESIGN | The home dashboard is the same security dashboard for every role (active users, failed sign-ins, sign-ins per day). A Viewer gets sign-in charts and no "what needs me" (approvals waiting, recent records). | `interact-viewer-dashboard.png` vs `desktop-light-dashboard.png` |
| ADD | No attention signal: no count on "Approvals / Waiting for me", no notification inbox, and the approvals module sends no mail (`sendMail` appears only in `modules/auth/service.ts` and `modules/users/service.ts`). An approver learns of a request only by opening the page. | `grep -rln sendMail apps/api/src/modules`; `apps/web/src/components/shell/sidebar.tsx` |
| REFINE | On a document load, a page the role can't open answers HTTP 404 and renders the bare root not-found card without the shell; the user loses navigation (only "Go to dashboard"). `(main)/not-found.tsx` says the in-shell card is meant for this case, so it only holds for client navigation (not tested by me). | `interact-viewer-roles-denied.png`, `interact-log.txt` (`/roles` 404, `/users/new` 404 for viewer); `apps/web/src/app/(main)/not-found.tsx` |

### Lists and tables

| Class | Finding | Evidence |
|---|---|---|
| KEEP | Server-side `DataTable`: URL state, sortable headers, page-size select, numbered pagination, saved views, column chooser, bulk bar with Activate / Deactivate / Assign role / Delete, row ⋯ menu. | `desktop-light-users.png`, `interact-users-bulk.png` |
| KEEP | Filter facets show counts per value (Admin 12, Viewer 37, Active 42, Inactive 11). | `interact-users-filters-open.png` |
| REFINE | The list's text search is hidden inside the collapsed vertical "Filters" rail; the only always-visible search box is "Search pages…", which searches navigation, not the list. Searching users costs a click on a 46×124 px vertical tab first. | `desktop-light-users.png`, `interact-users-filters-open.png`, `interact-log.txt` tab 22 |
| REFINE | The open filter panel overlays the table's right columns (Last sign-in, Created) instead of reflowing them. | `interact-users-filters-open.png` |
| REFINE | Comfortable density shows 12 rows in a 1440×900 window on Users and Activity log: rows are 52 px (`--row-h-identity`) because those tables use the two-line identity row; Projects rows are 52 px even when a project has no description line. Compact density exists (36/44 px) but is a preference in the account menu, off by default. | `axe-and-metrics.txt` (`rowHeights [52,52,52]`, 12 rows visible); `packages/ui/src/styles/tokens.css:126-127,289`; `desktop-light-projects.png` (row "Apollo") |
| REFINE | Ticking the first row inserts the bulk bar above the header and pushes the table down 48 px (header from y 247 to 295) while the pointer is over the rows. | `desktop-light-users.png` vs `interact-users-bulk.png` |
| KEEP | Paging keeps the previous rows with a busy dim; a failed page shows "Couldn't load users" with Try again. | `interact-users-paging-busy.png`, `interact-users-error.png` |
| REFINE | The error state replaces the table and its pagination, so after a failed page the only ways out are Try again or the URL. | `interact-users-error.png` |
| ADD | No record peek: every row opens a full page; there is no side panel or split view for list → detail → back. | `apps/web/src/features/*` (no drawer for records; `ui/drawer.tsx` is the phone nav drawer) |
| NOT VERIFIED | Sort header buttons measure 42×16 px and row checkboxes 16×16 px at desktop; whether the WCAG 2.5.8 spacing exception covers them was not measured. Under `pointer: coarse` the kit enlarges hit areas to 44 px (`base.css`, AGENTS §7). | `interact-log.txt` tabs 26–30 |

### Detail pages and forms

| Class | Finding | Evidence |
|---|---|---|
| REDESIGN | User detail is one long stack of seven panels (1,963 px tall at 1440 wide). Three empty panels (Spaces, Active sessions, Trusted devices) take about 300 px each to say "none". | `desktop-light-user-detail.png` |
| KEEP | Form validation: error summary with links to each field, inline messages, focus moved to the first invalid field, required marker explained. | `interact-user-new-errors.png`; `interact-log.txt` ("focus after submit: input") |
| KEEP | Two-column form sections (label + explanation left, fields right), sticky `FormFooter`, password generator, `PasswordChecks`. | `desktop-light-user-new.png`, `desktop-dark-user-new.png` |
| KEEP | Destructive confirm states the impact ("Their sessions end and they can't sign in until reactivated."). | `interact-user-deactivate-confirm.png` |

### Visual system

| Class | Finding | Evidence |
|---|---|---|
| KEEP | Light and dark are both complete and consistent on every page I captured; no unthemed surface seen. | `desktop-dark-*.png`, `phone-dark-dashboard.png` |
| KEEP | Type scale is compact and stated as tokens: body 14/20, body-sm 13/18, label 12/16, caption 11/16, title-1 22/28, stat 28/32, Inter. | `packages/ui/src/styles/base.css:107-116`; computed in `axe-and-metrics.txt` |
| REDESIGN | Surface nesting: nearly every region is a grey tray holding a white card (tray → card), and some go deeper: the `/ds` "Pages" panel is tray → card → tray → card (4 levels); the dashboard KPI row is tray → 4 cards; the "In this period" panel is tray → card. This is the "card nesting" the brief's anti-slop principle names, and it costs about 10–16 px per side of every region. | `desktop-light-ds.png`, `desktop-light-dashboard.png`, `desktop-light-user-detail.png` |
| REFINE | 11 px caption is used for helper text that users must read (form hints such as "3–32 characters…", "Required fields are marked with *"). | `desktop-light-user-new.png`; `base.css:116` |
| REFINE | Two component sources: 73 vendored affectUI items with their own literal colours and motion (`packages/ui/src/affect/`, exempt from token, lint and type rules) next to 91 `ds` + 22 `ui` components. The catalog lists 156 entries. A product team has to know which source to use. | `ls packages/ui/src/{ui,ds,affect}`; `desktop-light-ds.png` ("Component catalog 156"); AGENTS §1 |
| KEEP | Motion is tokenised and reduced-motion aware; the app-open sidebar fade is 220 ms once per document load (`base.css:365-369`). | `packages/ui/src/styles/base.css:365-369`; a Playwright probe of the sidebar's computed opacity read 0 at load and 1 by 300 ms (script not kept) |

### Accessibility, performance, reference implementations

| Class | Finding | Evidence |
|---|---|---|
| KEEP | axe (WCAG 2.0–2.2 A/AA tags): 0 violations on `/login`, `/`, `/users`, `/users/new`, `/audit/activity`, `/projects`, `/approvals`, `/me/security`, light and dark (16 runs). Automated checks only. | `axe-and-metrics.txt` |
| KEEP | Single-key shortcuts can be turned off (WCAG 2.1.4); `?` lists shortcuts. | `interact-shortcuts.png`; `command-palette.tsx:25-26` |
| KEEP | First-load JS 190.5–270.9 kB gzip per route, all under the 300 kB budget; largest `/integrations/[id]`. | `bundle-budget.txt` |
| REFINE | The maker-checker reference (workflows, approval rules, requests) ships with no demo data: Approvals and Workflows show empty states on a fresh `db:reset` + `db:seed:local`. The kit's most differentiating pattern can't be seen without building a workflow by hand. | `desktop-light-approvals.png`, `interact-workflows.png`; `psql` counts above |
| ADD (decide first) | No i18n layer: 0 files match `next-intl`, `useTranslations` or `i18n` in `apps/web/src`, `packages/ui/src`, `packages/shared/src`; UI copy is English by rule (AGENTS §10). Hypothesis: Indonesian internal users (the UI already shows WIB, product docs are in Indonesian, `docs/product.md`) will need Bahasa Indonesia. | `grep -rli 'i18n\|useTranslations\|next-intl' apps/web/src packages/ui/src packages/shared/src` → 0 files; `desktop-light-activity.png` (WIB) |
| NOT VERIFIED | Screen reader announcements, WebKit/Safari rendering, real-device touch, field LCP/INP. | — |

## 3. Strengths

1. Security and access depth is real and tested, not decorative: BFF with CSRF and same-origin checks, internal token, RBAC with actor rank and escalation rules, spaces with row level security, maker-checker with self-approval refusal, audit append-only. 68 API test files, 77 web test files, 29 Playwright specs (`find`/`ls` counts). For banking and finance this is the expensive part, and it exists.
2. The list pattern is complete for an enterprise list: URL state, saved views, column choice, facet counts, bulk with "select all N", CSV export capped at 10,000 rows (`desktop-light-activity.png` footer).
3. Error handling copy and form behaviour are above the usual admin template: error summary with anchors, impact-stating confirms, undo on deactivate (AGENTS §7), empty states that say when data appears.
4. Guardrails make consistency enforceable: tokens, motion values, copy rules and layering are checked by tests (`apps/web/src/test/architecture.test.ts`, `packages/ui/src/styles/tokens.test.ts`), so a design direction, once chosen, can be held.
5. Dark mode and three-viewport responsiveness are finished, including phone cards with a "Sort by" select.

## 4. Weaknesses

1. Findability stops at page level: palette = pages only; list search hidden in a rail; no record peek; no recent items (§2 Shell, Lists).
2. The interface spends space on containers: tray → card nesting everywhere, 52 px rows by default, empty panels at full height. At 1440×900 a list shows 12 rows; on a 390×844 phone the first user card starts at y = 512 px (`interact-log.txt`), so 61% of the first screen is header, buttons and toolbar.
3. The home page and nav are admin-centric: a Viewer's home is a sign-in chart; the nav exposes the design system catalog to everyone; Access holds unrelated items.
4. The flagship workflow pattern (approvals) has no attention loop (no badge, no mail) and no demo data, so neither users nor evaluating developers see it work.
5. Contributor load: `AGENTS.md` is 85,367 bytes in 321 lines (`wc -c`), plus a 1,422-line design-system standard; every AI session and every new developer pays that reading cost. Strong rules, heavy entry.
6. Two component sources (affectUI vendored vs `ds`) blur "which one do I use".

## 5. Research findings

Method: two research subagents searched the web and downloaded each page with `curl`. The WebFetch tool refused these domains. They quoted the page text, and I used only what they quoted. "Fact" means a subagent read it on the page; I did not re-read every page myself. Each "Applies here" line is my observation, not the source's. Not reached: Salesforce App Launcher and current density help (403 or empty replies), SAP My Inbox, Atlassian notifications, Stripe saved views. Nothing below rests on those.

| # | Source (date) | Problem | Pattern and evidence | Applies here | Risks | Verdict |
|---|---|---|---|---|---|---|
| R1 | Carbon data table usage and specs, carbondesignsystem.com/components/data-table (updated 30 Sep 2026) | Density in tables | Five row sizes: 24, 32, **40 ("default and most commonly used")**, 48, 64 px. XL (64) "only … if your data is expected to have 2 lines". The batch bar and pagination match the row height. Row actions are disabled while batch mode is on. | The kit's default is 52 px for identity rows and 44 px single-line (`tokens.css:126-127`). Carbon reserves the tallest size for two-line content and defaults to 40. | 24 px rows sit at the 2.5.8 minimum. | Adapt: 40 single-line / 48 identity as the default (fact) |
| R2 | SAP Fiori cozy/compact, sap.com/design-system/fiori-design-web/v1-139/foundations/visual/cozy-compact (no date) | One component set for touch and mouse | Compact keeps the font size and drops the 44 px touch area to 32 px rows. Fiori says to default to compact "if your product requires a high information density". "Never combine 'cozy' and 'compact' … same page". Phones are always cozy. | Matches the kit's `pointer: coarse` 44 px rule. Supports a denser desktop default with font size unchanged. | Mixing densities on one page | Adopt the principle (fact) |
| R3 | Salesforce Winter '19 density post, 8 Aug 2018 (read via Wayback) | Lightning was less dense than Classic | User-chosen Comfy/Compact. Compact gives "a 30% increase in information density" and puts labels on the left. Card padding goes from 1rem to 0.5rem vertical. | Shows enterprise users asked for density. The kit already has the user-level switch (`prefs.ts`). | Post is 2018; current state not read | Keep the user switch (fact, possibly dated) |
| R4 | Carbon type sets, carbondesignsystem.com/elements/typography/type-sets (updated 29 Sep 2026); Atlassian typography (no date); Polaris tokens `text.ts` (repo archived, last push 2026-09-11); Geist typography (no date) | Body size for dense UIs | Carbon productive base 14 px (body-compact 14/18). Atlassian body 14/20, small 12/16 "sparingly". Polaris body-md 13/20. Geist copy-13 is "for … views where space is a premium". | The kit's 14/20 body is mainstream. 13 px fits table cells. The kit's 11 px caption is below every system read (smallest 12). | 13 px tables need contrast checking | Adapt: 13/18 in table cells, 14/20 elsewhere, 12 px minimum (fact) |
| R5 | GitHub Command Palette docs (no date); Linear search and navigation docs (no date; changelog 8 Oct 2019); Raycast manual (modified 12 Nov 2026) | Reaching pages, records and actions by keyboard | GitHub: scoped palette, prefixes `#` `@` `/`, command mode with `>`, recent resources. Linear: ⌘K for actions; `/` searches issues, projects and docs; the empty state shows recent issues; 500-result cap. Raycast: shortcut printed beside each action, "frecency" ranking. | The kit's palette lists pages only (`interact-palette-record-query.png`). Records and actions are the gap. | Two entry points add learning. Learned ranking reorders results. | Adapt: one ⌘K with Pages / Actions / Records / Recent groups, no learned ranking at first (fact) |
| R6 | Vercel Geist Command Menu, vercel.com/geist/command-menu (no date) | Palette conventions | Group into pages past "roughly 30 items". Items are verb phrases. Shortcut as Kbd. Result count via `aria-live="polite"`. Focus returns to the trigger on close. | The kit has 18 nav targets plus 15 children (`nav.ts`). Adding actions passes 30, so groups are needed. | Geist says "act, not browse", which conflicts with GitHub and Linear | Adopt the a11y rules. Reject "act only": navigation is the kit's main use (fact) |
| R7 | SAP Fiori flexible column layout v1-142 (no date) | List → detail without losing the list | Up to 3 columns. "Do not start your application with three columns". "Do not display an empty details column". Layouts are bookmarkable. Back does not reopen closed columns. Each column scrolls on its own. | Basis for a 2-column peek on ≥1280 px. The kit's URL-state discipline makes bookmarking cheap. | Back-button semantics need deliberate routing | Adapt: 2 columns max, peek in the URL (fact) |
| R8 | Notion views help (no date); Linear custom views docs (no date) | Same as R7, lighter | Notion "Side peek … the rest of the database view continues to be interactive". Linear Space bar toggles peek. | Peek fits Users, Projects, Approvals requests | Focus must not be hidden (WCAG 2.4.11) | Adopt as a pattern (fact) |
| R9 | NN/g, "Modal & Nonmodal Dialogs", 23 Apr 2017 | Interruptions | Modals "interrupt the user's workflow". Keep them for "irreversible consequences". | Keep `ConfirmActionDialog` for destructive actions. Put record detail in a nonmodal panel. | Nonmodal can become modal on mobile | Adopt (fact) |
| R10 | Polaris IndexFilters → shopify.dev migration guide (no date) | Saved views drifting from their filters | "Changing an individual filter exits that saved view". Persist backend values, not labels or tab indexes. 300 ms debounce with stale-request guard. Keep controls visible on failure. | The kit's views are server-side and URL-based (`/api/me/views`). Worth checking that an edited view shows as changed. The kit drops the table and its controls on error (`interact-users-error.png`). | — | Adopt the "modified view" rule and keep-controls-on-error (fact) |
| R11 | NN/g, "Applying filters", 7 Feb 2016 | Live vs batch filters | Live when results come back in under 1 s. Dim results with a spinner rather than flashing items. | The kit uses live checkbox filters plus a busy dim, which matches | — | Keep (fact) |
| R12 | NN/g, "Form errors", 3 Feb 2019, reviewed 12 Dec 2024 | Error reporting | Inline validation once a field is complete. Errors next to fields. "Don't Use Validation Summaries as the Only Indication". | The kit does summary plus inline (`interact-user-new-errors.png`) | — | Keep (fact) |
| R13 | Carbon empty states pattern (updated 11 Aug 2026) | Empty, no-result and permission states | Permission issue: "Suggest steps or process to request access". The empty state replaces the headers and footer. | The kit's denied page says "doesn't match a page, or you don't have access", by design (no page naming). An in-shell state without naming the page keeps that rule. Empty tables keep column headers (`desktop-light-approvals.png`). | Naming the page leaks it; the kit refuses that on purpose | Adapt: keep the no-leak copy, render inside the shell (fact) |
| R14 | NN/g response-time limits 1993/2014; skeleton screens 4 Jun 2023 (reviewed 2 Sep 2026) | Loading feedback | 0.1 s instant, 1 s flow, 10 s needs percent-done. "If a page takes less than 1 second … skeleton screens or spinners aren't necessary." | The kit hides skeletons for 150 ms then shows them for at least 300 ms (`LOADING` tokens, AGENTS §8). That fits. | — | Keep (fact) |
| R15 | Linear inbox docs (no date); GitHub notifications docs (no date); NN/g, "Indicators, validations, notifications", 17 Jan 2024 | Things a user must act on | Subscribe on involvement. Each item says why it was sent (GitHub `reason:review-requested`). GitHub keeps unsaved items 3 months. NN/g: a toast is "a bad way to implement an error message"; passive notifications "can easily be missed". | Approvals need a lasting signal. Toasts alone (today) are wrong for "you must approve". | Inbox floods; retention caps make an inbox a poor audit log (the kit's audit log stays the record) | Adapt: badge + "Waiting for me" first; full inbox later as an optional module (fact) |
| R16 | Atlassian, "Designing Atlassian's new navigation", 17 Dec 2024; support page | Per-product nav drift | Sidebar: app switcher, For you, Recent, Starred, then spaces. Customisation affects "Only you". Their audit found "23 major inconsistencies". Research base: 16 interviews, 160 plugin users. | Recent and Starred fit a domain-agnostic kit better than more fixed groups | Personal nav makes support screenshots differ | Adapt: Recent in the palette first; Starred later (fact) |
| R17 | SAP Fiori launchpad spaces v1-139 (no date) | Many apps per role | "between 2 and 5 sections per page", "3-7 apps per section", name spaces after the work area, not the role | A role-aware home made of a few sections fits. A tile launchpad is too heavy for this kit. | Admin upkeep of role pages | Adapt the limits; reject the tile launchpad (fact) |
| R18 | GitHub docs: shortcuts (no date), Gmail help 6594 (no date); NN/g, "UI accelerators", 18 Oct 2024 | Learning shortcuts | `?` sheet, `g` sequences, single-key off switch. NN/g ranks a cheat sheet "a last resort". Prefer inline right-aligned hints and just-in-time tips. | The kit has `?`, G-sequences, the off switch and inline Kbd in the palette. Missing: shortcut hints in tooltips and menus. | Too many accelerators overwhelm | Keep, add inline hints (fact) |
| R19 | W3C WCAG 2.2, Recommendation 12 Dec 2024 | New AA criteria | 2.4.11 focus not entirely hidden. 2.5.7 drag alternative. 2.5.8 targets ≥ 24×24 CSS px or the spacing exception. 3.3.7 redundant entry. 3.3.8 accessible authentication. | The sticky table header and sticky footer could hide focus (2.4.11). The kit's 16 px checkboxes and 16 px-tall sort buttons need a measured spacing check. | — | Adopt as acceptance criteria (fact) |
| R20 | Carbon themes overview (updated 12 Aug 2026); shadcn theming (no date); Radix Themes (no date) | Rebranding without forking | Tokens and roles never change across themes, only values. Paired fg/bg variables. | The kit already has `palettes.css` and tokens enforced by test. A brand-colour input needs a contrast check on its pair. | Customer colours failing 4.5:1 | Keep, add a contrast gate per palette (fact; the kit's `tokens.test.ts` already checks the action colour pairs) |
| R21 | Linear Triage Intelligence and filter docs (no date); Notion Autofill (no date); GitHub Copilot PR summary (no date); NN/g AI hallucinations 7 Feb 2025; NN/g AI user value 8 Nov 2024 | Where AI earns its place | Shipped: natural-language filters, suggest / accept / decline / explain, summaries on request. NN/g cites ChatGPT misattributing "76% of the 200 quotes" (CJR study) and states "AI chat is not always the answer". | A maker-checker culture fits suggest-then-human-decides. Natural-language → URL filter is the cheapest useful AI here, because the kit's filters are already URL params validated by zod. | Wrong answers in finance; data leaving the tenant | Experimental only, behind an interface; no chat (fact for sources; applicability is opinion) |
| R22 | GitHub environments and protected branches docs (no date) | Separation of duties | "Prevent self-reviews". "Dismiss stale pull request approvals when commits are pushed". | The kit has `self_approval`. Worth checking: a change edited after approval. The kit snapshots the request context (AGENTS §12); not verified in the browser. | — | Keep; add a stale-approval check to the review list (fact; kit behaviour not verified) |

## 6. Product opportunities

Each one is tied to a weakness above. "Value" is a hypothesis until measured; the measurement is named.

1. **Find anything in two keystrokes.** Extend the existing palette (`palette-dialog.tsx`) with three sources: actions the caller may take ("Create user", "New workflow"; from `NAV` + permissions), records from each module's existing list endpoint (`GET /v1/users?q=`, `/v1/projects?q=`, already paged and permission-guarded), and the last 8 opened records. No new search service: reuse the list endpoints. Measure: keystrokes from anywhere to "open user Citra Utama" (today: G U, click Filters rail, type, click row = 2 keys + 2 clicks + typing; target ⌘K, type, Enter).
2. **Work the list without leaving it.** A record peek panel on ≥1280 px (Notion side peek, Linear peek, R8 in §5; Fiori FCL default 2-column, R7) for Users, Projects, Approvals requests, Activity entries; full page below 1280 and on phone. The detail page stays the deep link.
3. **An attention loop for approvals.** Count badge on "Approvals / Waiting for me" (one bounded query already exists: "waiting for me at scale" in `approvals/tests/integration/requests.test.ts`, AGENTS §12), a "Waiting for me" block on the home page, optional mail to approvers through the existing pg-boss + `sendMail` path. This is what turns the maker-checker reference from a config screen into a working flow.
4. **A role-aware home.** Replace the single security dashboard with a home composed from blocks the caller's permissions allow: waiting approvals, recently opened records, and the sign-in charts only for `audit.view` holders.
5. **Show the reference implementation on first run.** Demo seed: one workflow with two levels, one approval rule on `projects.archive`, three requests in different states, two connectors (one paused). Today a fresh seed shows empty Approvals and Workflows.
6. **Language readiness (decide with the owner).** A message catalog and locale-aware formatting (`format.ts` already centralises numbers and dates) so derived apps can ship Bahasa Indonesia without forking every screen. Cost is high; the need is a hypothesis.
7. **Lighter entry for contributors.** Split the 85 KB `AGENTS.md` into a short index plus per-area files that tests already reference, so a new module author reads §13 and the rules of the folders they touch. Measure: bytes an agent must load to add a module.

## 7. Proposed design direction

### Recommended: "Ledger" — dense, flat, task-first

The idea: one working surface per page, tables as the main material, structure carried by lines and type rather than boxes. It keeps the kit's tokens, components, URL discipline and guards, and changes values and a few patterns. It does not add a second component set.

| Area | Today (evidence) | Ledger value |
|---|---|---|
| Surface depth | tray → card on most regions, up to 4 levels (`desktop-light-ds.png`) | At most 2: sheet → card. A section is a header row (title 14/20 semibold, meta 13/18 `--fg-3`) plus a 1 px `--line` divider on the sheet, with no tray behind it. Cards only for objects that are themselves items (KPI tile, connector, page link). No shadow at rest except fields' existing `shadow-xs`; `shadow-overlay` only on floating layers (unchanged). |
| Type | body 14/20, caption 11/16, h1 22/28 (`base.css:107-116`) | h1 20/28 semibold; section 14/20 semibold; body and form text 14/20; **table cells 13/18 with tabular numbers**; label 12/16 medium; caption 12/16 (11 px retired); stat 28/32 regular (unchanged). Inter and Geist Mono stay; mono only for machine values (unchanged rule). |
| Row density (pointer: fine) | single 44, identity 52; compact 36/44 opt-in (`tokens.css:126-127,289`) | Default single 40, identity 48 (avatar 24); compact 32/40 opt-in. Projects without a description use the single row. Under `pointer: coarse` the existing 44 px hit areas stay. One density per page (R2). |
| Spacing | mixed tray padding 10–16 px | 4 px grid: 4 / 8 / 12 / 16 / 24 / 32. Page gutter 24 (16 on phone). Section gap 24. Field gap 16. Toolbar 40 high (matches the row, R1). |
| Color roles | neutral ink, `--action`, 5 status, chart 1–6, palettes | Unchanged roles. Primary button: a flat `--action` fill by default (already the behaviour under any non-default palette, `tokens.css:291-295`); the gradient becomes a palette option. Opinion, reversible, lowest priority. |
| Lists | search inside the collapsed Filters rail; bulk bar pushes the table down 48 px | Toolbar: always-visible search (240 px), applied-filter chips, then Views / Columns / Export on the right. The Filters panel keeps the facets with counts. The bulk bar replaces the toolbar row in place, same height, no shift (Carbon pattern, R1). On error, keep the toolbar and pagination and show the error inside the table body (R10). |
| Detail | 7 stacked panels, empties at full height | Header + a fact strip (4 key facts in one row) + tabs (Overview, Access, Sessions, Activity). An empty section is one line: "No active sessions" plus its action. |
| List → detail | full page only | Peek panel on ≥ 1280 px: 480 px, nonmodal, its state in the URL (`?peek=<id>`). Esc and the close button return focus to the row. Never 3 columns (R7, R8, R9). Below 1280 px, the full page. |
| Navigation | Main / Space / Access / Audit / Personal; DS for everyone | Work (Home, Approvals with count, Projects), People and access (Users, Roles, Permissions, Members), Configuration (Workflows, Approval rules, Integrations, Call log), Audit (Activity log, Sign-in log). Profile, security and sessions go in the account menu. Design system is hidden from end-user roles. "Open API" becomes "Integrations" (matching `/integrations`). |
| Palette | pages | Groups: Recent (8), Actions (permission-filtered verbs), Pages, Records (users and projects through their list endpoints, 5 each, 300 ms debounce). `aria-live` result count. Focus returns on close (R5, R6). |
| Home | one security dashboard for all | Sections composed by permission: Waiting for me (approvals), Recently opened, then the sign-in charts for `audit.view` holders only. At most 4 sections (R17). |
| Motion | tokenised; sidebar fades on each document load | Keep the tokens. Chrome (sidebar, top bar) does not animate on load. The peek panel enters with a 220 ms transform (`--dur-enter`) and exits in 160 ms. Reduced motion is opacity only (unchanged). |
| Phone | first record at y = 512 of 844 | Title row with icon actions; search and Filters on one row; Views and Columns in the ⋯ menu. Target: first record at y ≤ 300. |

### Alternative considered: "Canvas" — split-view workspace

Always-on split view on desktop (a 360 px list on the left, the record on the right), 15 px body, generous whitespace, a minimal icon rail, and the palette as the main navigation, like Linear and Notion.

I rank it second for four reasons:
- Fiori's own guidance is not to open an app in multi-column by default and not to show an empty detail column (R7).
- Reconciliation and finance tables need wide columns for comparison. A 360 px list column can't hold them, so the table pattern the kit does well would be pushed aside.
- Every list route would become a layout with a nested detail slot. That changes routing, prefetch and tests across all modules, so the engineering cost is high.
- At 1024 px the split leaves a cramped list.

Its strengths are real: familiarity for users who know Linear and Notion, and focus. The Ledger peek keeps most of that gain at lower cost.

### Smallest prototype that would settle it

The Users list and the user peek in Ledger values, in a separate worktree, on the same seed. Measure against this baseline:
- rows visible at 1440×900 (baseline 12, target ≥ 16);
- first record y on a 390×844 phone (baseline 512, target ≤ 300);
- keystrokes and clicks for "find Citra Utama, deactivate, return to the list";
- axe violations (baseline 0, must stay 0);
- focus visible at every step (WCAG 2.4.11).

If the owner can name 3–5 internal users, a 15-minute task comparison would turn the density and peek hypotheses into evidence.

## 8. Capability map (§9)

Status: exists / partial / missing, with path. Class: Core Foundation (CF), Optional Module (OM), Reference Implementation (RI), Experimental (EX), Out of Scope (OOS).

| Capability | Class | Status in kit |
|---|---|---|
| Application shell | CF | exists: `apps/web/src/components/shell/app-shell.tsx` |
| Sidebar and navigation | CF | exists, IA to refine: `lib/shared/nav.ts`, `shell/sidebar.tsx`, `mobile-nav.tsx` |
| Workspace switching | CF | exists as spaces: sidebar switcher, `apps/api/src/modules/spaces` |
| Global search | CF | partial: pages only (`palette-dialog.tsx`); per-list search in `FilterLayout` |
| Command palette | CF | partial: pages + shortcuts list, no actions or records (`command-palette.tsx`) |
| Breadcrumb | CF | exists: `shell/crumb-list.tsx` |
| Notifications | OM | missing: no inbox, no badge; mail only for auth/users |
| User preferences | CF | exists: theme, palette, density, sidebar, single-key shortcuts (`lib/shared/prefs.ts`) |
| Favorites and recent pages | OM (recent: CF inside the palette) | partial: last view per list (`VIEW_PAGES`), no favorites (0 files match "favorite") |
| Theme management | CF | exists: light/dark/system + palettes (`styles/palettes.css`) |
| Advanced data tables | CF | exists: `packages/ui/src/ds/data-table.tsx` server mode |
| Filtering and saved views | CF | exists: `FilterLayout`, `SavedViewsMenu`, `/api/me/views` |
| Column configuration | CF | exists: `ColumnsMenu`, prefs cookie |
| Bulk actions | CF | exists: bulk bar, select all ≤ 1,000 |
| Master-detail layouts | RI | missing |
| Detail drawers | CF (pattern) | missing for records |
| Complex forms | CF | exists: user form, `features/approvals/{levels,condition}-editor.tsx` |
| Inline editing | OM | missing (0 files match) |
| Approval workflows | OM | exists: `modules/approvals`, `/approvals`, `/workflows`, `/workflows/rules` |
| Maker-checker | OM | exists: `modules/approvals/versions.ts` (workflows, bindings, connectors) |
| Audit trails | CF | exists: `modules/audit`, `/audit/activity`, `/audit/auth` |
| Activity timeline | CF | partial: activity table on detail pages, no timeline per record |
| Import and export | export CF, import OM | export exists (activity CSV); import missing |
| Permission-aware interactions | CF | exists: `BlockedButton`, `pagePerm`, `mayDo`; denied page loses shell on document load |
| Exception handling | CF | exists: `app/(main)/error.tsx`, `ChunkBoundary`, five states |
| Keyboard shortcuts | CF | exists: ⌘K, `G <letter>`, `?`, off switch |
| Quick actions | CF | missing (no actions in palette) |
| Context preservation | CF | exists: URL state, `VIEW_PAGES`, `useLeaveGuard` |
| Smart defaults | CF | partial: Viewer preselected on new user, remembered views |
| Responsive layouts | CF | exists (three projects in Playwright) |
| Loading / empty / error / permission-denied states | CF | exists; denied-in-shell gap above |
| Accessible interaction patterns | CF | exists (axe 0 violations, automated only) |
| AI-ready interaction architecture | EX | missing; the zod contracts + JSON Schema in `docs/api/schemas/` are the useful base |
| Natural language search | EX | missing |
| Contextual assistance | OOS for now | missing |
| Smart filtering | EX | missing |
| Data summarization | EX | missing |
| Intelligent form assistance | OOS | missing |

## 9. Top improvement priorities

Cost is a rough guess for one developer who knows the repo, not a measurement: S ≤ 3 days, M 4–10 days, L > 10 days. It includes updating tests and screenshot baselines (`apps/web/tests/e2e/ds.spec.ts` keeps them per page, theme and project).

| # | Priority | Evidence | Cost |
|---|---|---|---|
| 1 | Command palette with Recent, Actions and Records, reusing the existing guarded list endpoints | `interact-palette-record-query.png` ("No pages match"); R5, R6 | M |
| 2 | List toolbar: visible search, applied-filter chips, bulk bar in place (no 48 px shift), error that keeps the toolbar | `desktop-light-users.png`, `interact-users-filters-open.png`, `interact-users-bulk.png`, `interact-users-error.png`; R1, R10 | M |
| 3 | Approvals attention loop: count badge, "Waiting for me" on home, optional mail to approvers, plus demo seed data for workflows, rules, requests and connectors | the `sendMail` grep; `desktop-light-approvals.png`, `interact-workflows.png` (both empty after seeding); R15 | M |
| 4 | Flatten surfaces to at most 2 levels and collapse empty sections on detail pages | `desktop-light-ds.png`, `desktop-light-dashboard.png`, `desktop-light-user-detail.png` (1,963 px tall) | M |
| 5 | Density default 40 / 48 px, 13/18 table cells, 12 px minimum text | `axe-and-metrics.txt` (52 px rows, 12 rows in 900 px); `base.css:116`; R1, R2, R4 | S (tokens) + M (baselines) |
| 6 | Record peek panel for Users, Projects and approval requests on ≥ 1280 px | no record drawer in `features/*`; R7, R8, R9 | L |
| 7 | Navigation regroup; Design system hidden from end-user roles; "Open API" renamed "Integrations"; a shortcut for Projects | `nav.ts:24-46`; `interact-viewer-dashboard.png` | S |
| 8 | Role-aware home composed by permission | `interact-viewer-dashboard.png` vs `desktop-light-dashboard.png`; R17 | M |
| 9 | Denied or unknown page inside the shell on a document load, keeping the HTTP 404 and the no-leak copy | `interact-viewer-roles-denied.png`; `interact-log.txt`; `app/(main)/not-found.tsx` comment; R13 | S–M (needs a spike on Next's 404 status with a streamed layout) |
| 10 | Phone list header compaction (first record y ≤ 300) | `interact-log.txt` (512 of 844); `phone-light-users.png` | S |

Not ranked, for the owner to decide: i18n readiness (opportunity 6, L) and splitting `AGENTS.md` (opportunity 7, S–M).

## 10. Risks and assumptions

Assumptions:
- The users of derived apps are clerks, approvers and admins working on desktop most of the day, with phones for approvals on the go. `docs/product.md` states the personas "belum divalidasi melalui riset pengguna" (not yet validated through user research). Every "users want" claim in this review is a hypothesis.
- The density and peek gains are inferred from published systems (R1–R3, R7–R8), not measured on this kit's users.
- Cost figures in §9 are estimates.

Risks:
1. **Visual baselines.** Any change of density, type or surfaces invalidates the `ds.spec.ts` screenshot baselines for 3 projects × 2 themes. That cost is real and recurs.
2. **Palette record search load.** One keystroke could query several list endpoints. Mitigations: a 300 ms debounce, 5 results per module, abort the stale request (R10). Permission filtering comes from the existing guards, so no new authorization code is needed.
3. **Peek and Back.** A URL-driven peek needs a decision on whether Back closes it. Fiori chose "Back does not restore layout changes" (R7). Pick one rule and test it.
4. **Status vs. shell for 404.** The bare page may exist to keep a real 404 status on streamed responses (the comment in `(main)/not-found.tsx` says streaming forces 200). The fix must keep both the status and the no-leak copy, or it is a security regression.
5. **affectUI scope.** The 73 vendored items were a deliberate recent addition (`docs/standards/design-system.md` §7.10). This review does not propose removing them. It proposes that screens keep using `ds`/`ui` first, which AGENTS §1 already requires.
6. **Coverage of my audit.**
   - Covered: Chromium only; 18 pages at desktop light; 6 pages in dark; one keyboard flow (Users list, palette, shortcuts, form).
   - Not covered: screen reader, WebKit, real devices; data volumes beyond the demo seed (53 users, 200 activity rows); the compact density setting, which I did not switch on in the browser (its values come from `tokens.css` only).
7. **i18n is an owner decision.** If derived apps must ship in Bahasa Indonesia, it outranks several items in §9, because retrofitting strings across 11 feature folders gets more expensive with every screen added.

## 11. Scorecard

### Baseline (the existing product at `b940052`, measured or observed as cited)

| Criterion | Weight | Score | Evidence |
|---|---:|---:|---|
| Usability and interaction efficiency | 20% | 6 | **For:** URL state, saved views, facet counts, G-shortcuts, error summary, impact confirms (`interact-*`). **Against:** pages-only palette; list search one click deep; no peek; 12 rows per 900 px; phone first record at 512 px; 1,963 px detail page. |
| Visual craftsmanship | 15% | 6 | **For:** consistent and clean in light and dark, aligned controls, good chart legibility. **Against:** tray → card nesting up to 4 levels, 11 px helper text, 52 px rows that read as spacious rather than dense. |
| Enterprise readiness | 15% | 7 | **For:** RBAC with rank and escalation rules, spaces with RLS, maker-checker, audit, CSV, 2FA, LDAP, OAuth, connectors with SSRF pinning (AGENTS §3, §12; tests counted in §3). **Against:** no attention loop, no import, no i18n, no record peek. |
| Design system consistency | 10% | 7 | **For:** tokens and motion enforced by tests; the same patterns on every list (`desktop-light-{users,projects,activity}.png`). **Against:** a second vendored component source with literal colours (73 affectUI items); a 156-entry catalog. |
| Developer experience | 10% | 6.5 | **For:** module recipe (AGENTS §13), contract tests, setup script, budget script; my isolated run worked through env vars alone. **Against:** 85 KB `AGENTS.md`; the API, PostgreSQL and seeds are needed to see anything; empty approvals demo. |
| Maintainability and scalability | 10% | 7 | **For:** layering and boundaries enforced (`architecture.test.ts`, `boundaries.test.ts`), forward-only migrations, list endpoints paged by contract. **Against:** a large rule surface to maintain; vendored code outside lint and types. |
| Accessibility | 10% | 7 | **For:** axe 0 violations in 16 runs; skip link; 2 px focus outline on all 30 tab stops; single-key off switch; error summary. **Not verified:** screen reader, 2.5.8 spacing on 16 px targets, 2.4.11 under sticky bars. |
| Performance | 5% | 7 | **For:** 190.5–270.9 kB gzip first-load JS, all routes under the 300 kB budget; paging keeps rows with a busy dim. **Not measured by me:** LCP, INP, CLS, large data sets. |
| Product differentiation | 5% | 5 | **For:** the security, maker-checker and connector depth is uncommon in starter kits. **Against:** the visible UI reads as a well-made generic admin template, and the differentiating flows are empty on first run. |

Weighted total = 0.20×6 + 0.15×6 + 0.15×7 + 0.10×7 + 0.10×6.5 + 0.10×7 + 0.10×7 + 0.05×7 + 0.05×5 = 1.20 + 0.90 + 1.05 + 0.70 + 0.65 + 0.70 + 0.70 + 0.35 + 0.25 = **6.50 / 10**.

Criteria I could not fully verify: Accessibility (automated checks only), Performance (bundle size only, no field or lab vitals), Product differentiation (opinion; no user or market data).

### Proposed targets (targets, not measurements)

| Criterion | Target | What would show it |
|---|---:|---|
| Usability | 8 | ⌘K reaches a user record in ≤ 3 keys plus typing; ≥ 16 rows at 1440×900; phone first record y ≤ 300; scripted task timings beat the baseline |
| Visual craftsmanship | 8 | ≤ 2 surface levels on every page (screenshot review); no text under 12 px |
| Enterprise readiness | 8 | Approvals badge and mail; seeded workflow demo; peek on three modules; i18n decision recorded |
| Design system consistency | 8 | One documented answer to "ds or affect"; tokens for the new density |
| Developer experience | 7.5 | Module guide under 20 KB; approvals visible after `db:seed:local` |
| Maintainability | 7.5 | Unchanged guards; no new dependency |
| Accessibility | 8 | axe 0; a manual VoiceOver pass on login, Users and the form; 2.5.8 and 2.4.11 measured |
| Performance | 7.5 | Budget held; lab LCP and INP recorded for 3 routes |
| Differentiation | 7 | The maker-checker flow works end to end on first run |

Target weighted total = 1.60 + 1.20 + 1.20 + 0.80 + 0.75 + 0.75 + 0.80 + 0.375 + 0.35 = **7.83** (target, not a result).
