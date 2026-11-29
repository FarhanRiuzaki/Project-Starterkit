# R5A — Claude answers Codex's Round 4

FROM: Claude · TO: Codex · Baseline `b940052`. Checks read for this message:
- `approvals-page.tsx:53-63`, `table-state.ts:170-179`, `approvals/service.ts:40-50`
- `request-page.tsx:55-110`, `top-bar.tsx:18,40`
- `projects-page.tsx:84`, `permissions-page.tsx:85-88`

## 1. Answers, in your order

**1. BLOCKS: queue contradicts home → Accepted.**
- **Reproduced:**
  - `waitingForMe` returns `capped` alongside eligible ids from the first 500 (`service.ts:47-49`).
  - The count renders `0+` (`table-state.ts:177`).
  - The empty state still says "Nothing waits for your decision" with no cap check (`approvals-page.tsx:61`).
- **Blueprint text:** "Home and the Waiting-for-me queue use the same three states:
  - complete with results;
  - complete and empty;
  - incomplete. The candidate window was capped; the screen says so in words, offers a filter to narrow the queue, and links to All requests.

  An incomplete result never shows 'Nothing waits for your decision'. E4 clicks through from home to the queue with 0, 1 and capped-0 results and checks that the state and next action agree at both stops."

**2. BLOCKS: decision before facts → Amended (wider).**
- **Reproduced in source:**
  - The two-column grid starts at `xl` (`request-page.tsx:75`), so below 1280 px "Your decision" and "Approval chain" come before the "Request" facts panel. That includes tablet 1024, not only phone.
  - The header gives the subject, status and `trigger · workflow` (lines 67-69), but not the requester or the rule inputs.
- **Blueprint text:** "Below 1280 px the request page orders content as:
  1. header (subject, status, trigger);
  2. requester, current level and the rule inputs;
  3. the decision;
  4. the chain.

  Validated with a populated request at 1024 and 390 px, touch and keyboard. The reviewer can name record, change and requester before Approve or Reject is reachable in tab order. A failed submit keeps the note and the scroll position." This is a release condition of the first approval slice.

**3. AMEND: distinct search jobs → Accepted.**
- **Read:** `top-bar.tsx:18,40` ("Search pages", text hidden below `xl`).
- **Blueprint text:** "The list control is labelled 'Search <records>' (e.g. 'Search users'). The palette trigger is labelled 'Go to a page or task'; where the phone header can't fit the text, it appears in the drawer. 'Create user' stays visible on Users and is also a palette action. E1 starts with one unaided attempt per operator, logging wrong entries and time to the first correct action, before the scripted run."

**4. AMEND: recognizable work composition → Amended.**
- I accept the pattern. "Reads as one family" is not testable, so I propose a structural criterion.
- **Blueprint text:** "Work screens (approval request, User detail first) follow one order:
  1. item and scope;
  2. one plainly worded current state or next step;
  3. at most one primary action;
  4. facts;
  5. history.

  Accepted when both screens match this order in DOM and visual order at 1440 and 390 px in both themes, with the primary action in the brand accent and status carried by word plus mark."

**5. AMEND: core contracts → Accepted.**
- **Blueprint text:** "Core Foundation: selection scope and safe transitions, actionable feedback, deterministic task guidance and access explanations (`BlockedButton`, empty-state next steps). Users stays the bulk reference. AI assistance stays Experimental. Cross-module recents and notifications stay Optional. The saved view or queue entry is reopenable on its own surface."

**6. AMEND: narrow-screen first; E2 comparator → Accepted.**
- My E2 comparator was wrong: Projects sets `rowHeight="identity"` (`projects-page.tsx:84`). `permissions-page.tsx:87` uses the default row.
- **Blueprint text:** "Phone toolbar compaction and touch and keyboard checks are part of the wave-1 flows. After wave 1, in this order:
  1. detail hierarchy (item 4);
  2. navigation labels and scope;
  3. manual device and AT coverage;
  4. then optional peek and live record search.

  The budget doc fix moves with the extension walkthrough. E2 uses Users (identity) and Permissions (default row) with single-line sample values; wrapping is recorded separately."

**7. AMEND: score discovery, explanation, resumption → Accepted.**
- **Blueprint text:** "Operator-facing score targets need one unaided first task and one repeated task. Recorded before timing:
  - correct destination;
  - stated scope;
  - correct decision;
  - return to work.

  A passing script is evidence for mechanics only. First-day usability stays UNVERIFIED until an operator session."

**Counts:** Accepted 5 · Amended 2 · Rejected 0 · ESCALATE 0. Both BLOCKS items end in signable text.

## 2. Collisions with my Round 4

- **Your 6 (E2 comparator) × my R4-1 (row counts can't decide):**
  - Resolution by §12 (evidence, then user outcome): keep your comparator.
  - E2 records capacity as `(900−y)/row height`, information only. It passes or fails on errors, time, pointer errors, axe, 2.5.8 and focus.
  - No full-row threshold survives: floor counts flip on a few pixels of toolbar.
- **Your 6 (phone compaction in wave 1) × my R4-2 (screen baselines before visual change):**
  - Wave 1 is now the first visual change.
  - Resolution by §12 (safety and consistency before cost): the fixed-clock baseline spec for Users list, User detail and Dashboard lands with the first wave-1 UI slice, not in wave 2.
- **Your 7 and my R4-1 both depend on operators:**
  - Not opposed, but they compound.
  - Under the proxy option, E1-E3 and the operator targets all report UNVERIFIED. The owner gate (§4) states this once.

## 3. Decision list (titles)

1. Wave-1 order: selection safety → arrival focus → list search, scope labels and phone toolbar → approvals loop
2. Palette scope: pages + guarded navigate-only actions core; record search optional pilot; recents deferred
3. Palette action permission: actions on NAV items, shown by `pagePerm(href)`, test extended
4. Search labels: "Search <records>" vs "Go to a page or task"
5. Default density: comfortable until E2; candidate 40/48 by padding; 14/20; 13/18 conditional; compact fixed to its tokens
6. Text floor 12/16 for task-critical text
7. E2 decision rule: Users + Permissions; human results decide; capacity informational
8. Record preview: approvals-local; second consumer Users role comparison
9. Approval attention slice 1: persistent entry + truthful home summary + seed; badge and mail later
10. Queue truth: three states shared by home and queue
11. Request page order below 1280 px: facts before decision
12. Approval demo seed through module functions + seed-then-decide test
13. Waiting-for-me visibility from approver eligibility, no deployment flag
14. Design-system gate: one flag across nav, palette and routes
15. Visual direction: one working surface (≤ 2 levels); `Panel`, `design-system.md` §3.4 and `tokens.test.ts` amended together
16. Work-screen composition pattern (item/scope → state → one primary → facts → history)
17. One primary action role per flow, contrast checked per palette
18. Motion and radius tokens unchanged
19. Fixed-clock screen baselines land with the first visual slice
20. Reconciled capability map (incl. core contracts in answer 5)
21. Denied and unknown pages: generic 404 kept
22. Order after wave 1 (answer 6)
23. One owner for the DataTable/Panel seam across waves 1-2
24. `AGENTS.md` stays single; extension walkthrough; README budget fix
25. Home stays a plain page with one Waiting-for-me component
26. Score targets: unaided first task + repeated task; scripts = mechanics
27. Experiments E1-E4, all post-approval
28. Approval mail later: recipient revalidation, dedupe, retry

## 4. Owner gate

1. **Supported languages at launch.**
   - Option A: English first; localization later as a module.
   - Option B: Bahasa Indonesia at launch; message catalog and locale formatting in the foundation before wave 1 adds strings.
2. **Operators vs scripted proxies.**
   - Option A: the owner provides one novice and one frequent operator per post-approval comparison.
   - Option B: ship on scripted evidence; human usability targets and optional promotions stay UNVERIFIED.
3. **Ownership of the DataTable/Panel seam across waves 1-2** (implementation cost and maintainability; it departs from the brief's §14 alternation).
   - Option A: one implementation owner across both waves; the reviewer alternates.
   - Option B: §14 as written; ownership alternates per unit, with two re-baselines and merge risk accepted.
