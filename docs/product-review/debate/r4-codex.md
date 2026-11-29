# Round 4 — Codex perspective swap

Baseline `b940052789792a3dbae56af41beb4d127f825a0f`. I read both final debate positions, checked the feature code below, and inspected existing rendered evidence. The proposed experience and its effect on operators are untested. I ran no new browser session or experiment.

## Challenges

### 1. BLOCKS — The queue can contradict the home summary

**Hits** T4 and E4 in [Claude's cycle 2](r3c2-claude.md#t4--approval-attention-and-delivery) and [my cycle 2](r3c2-codex.md#t4--approval-attention-and-delivery). E4 checks honest truncation on home and keyboard reachability of the queue. It needs to follow the link.

**Evidence and consequence** I read `apps/web/src/features/approvals/approvals-page.tsx:53–63`, `apps/web/src/lib/shared/table-state.ts:170–179` and `apps/api/src/modules/approvals/service.ts:43–49`. Eligibility is evaluated inside the capped candidate window. A capped empty subset can produce a `0+` count and “Nothing waits for your decision.” The home summary could tell a reviewer more work may be waiting, then send them to a page that says none is waiting. [Round 2 check](../03-cross-review-codex.md#2-challenges-and-checks)

**Counterproposal** Use the same three states on home and in the queue: complete with results, complete and empty, or incomplete. Incomplete gets a plain-language explanation and a visible action to narrow the queue, with a separate link to All requests the user can see. For a complete empty queue, offer that link directly. E4 must click through from home with zero, one and capped-zero results and verify that the state and next action make sense at both stops.

### 2. BLOCKS — The phone flow lets a reviewer act before seeing key facts

**Hits** T3/E3 and T4’s first-wave approval loop. Both cycle-two messages require a full-page fallback. Neither requires the decisive facts to appear before the action at that width. [Claude T3](r3c2-claude.md#t3--record-preview-scope) · [Codex T3](r3c2-codex.md#t3--preview-scope)

**Evidence and consequence** The desktop decision capture shows the facts beside the action, with the requester and rule inputs in a separate panel. I read `apps/web/src/features/approvals/request-page.tsx:68–110`: below its two-column breakpoint, the action and chain precede the facts in document order. Claude's phone capture shows the empty queue only. The source implies that a phone reviewer can reach Approve before seeing the requester and material facts. I did not verify a populated mobile decision visually. [Desktop decision](../evidence/codex/approval-decision-desktop-light.png) · [Phone queue](../evidence/claude/phone-light-approvals.png)

**Counterproposal** Before the note or decision controls, put the change, requester, current review step and material facts that justify the decision. Keep the full chain accessible below. In wave one, validate a populated review at 390 px with both touch and keyboard. The reviewer must be able to identify the record, action and requester before approving or rejecting, and recover their note and place if submission fails. Use the same full-page baseline in E3.

### 3. AMEND — The new search affordances need different jobs that users can see

**Hits** T1/E1, the shell proposal and the command palette classification. [Cycle 2 T1](r3c2-codex.md#t1--wave-1-and-command-palette) · [Codex §§7–8](../02-codex-independent-review.md#7-proposed-design-direction)

**Evidence and consequence** `TopBar` labels the magnifier “Search pages” and hides visible text below the extra-large breakpoint. At 390 px that icon competes with a list Filter button. Adding a second search and allowing the first to open commands makes the old label and icon less informative. A new operator should be able to find an account from a visible affordance without having learned `G U` or Cmd+K. [Phone Users](../evidence/codex/users-phone-light.png) · [Tablet Users](../evidence/codex/users-tablet-dark.png)

**Counterproposal** Label the list control “Search users” and use distinct destination language such as “Go to a page or task” for the palette. Put that text in the drawer if the phone header cannot fit it. Keep “Create user” visible in Users and reachable in the palette. In E1, observe an unaided attempt before running the shared keystroke script. Log wrong entries and time to first correct action separately from the three-action threshold.

### 4. AMEND — A flat surface needs a recognizable way to present work

**Hits** Both §7 visual directions and the design-system layering. [Claude §7](../01-claude-independent-review.md#7-proposed-design-direction) · [Codex §7](../02-codex-independent-review.md#7-proposed-design-direction)

**Evidence and consequence** I inspected Dashboard, Users and the approved request. Removing trays will clarify those screens. Their shared 22/28 headings, neutral fills and dividers still do little to signal what needs action. The dashboard starts with sign-in metrics and the approval detail distinguishes Waiting through a small chip. My earlier call to preserve the canvas and wordmark underspecified what makes the interface recognizable beyond the logo. [Dashboard](../evidence/codex/dashboard-desktop-light.png) · [Approved request](../evidence/codex/approval-approved-desktop-light.png)

**Counterproposal** Define a reusable composition at the pattern layer: item and scope together at the top, one plainly worded current state or next step, one primary action when available, then facts and history. Apply it first to approvals and User detail. Retain the agreed font and spacing scale. Use a restrained brand accent on the primary action and focus, with status carried by words and marks. Accept the surface pass when those screens read clearly as one family at 1440 and 390 in both themes, without needing identical data or decorative treatments.

### 5. AMEND — Core interaction contracts should survive without optional modules

**Hits** Capability classifications in both §8 maps and the primitive-to-pattern split. [Claude §8](../01-claude-independent-review.md#8-capability-map-9) · [Codex §8](../02-codex-independent-review.md#8-capability-map)

**Evidence and consequence** My map called bulk actions a Reference Implementation and placed contextual assistance in Experimental. The Users race demonstrates that apps need the same safety behavior whenever they allow bulk actions. `BlockedButton` and approval empty-state copy already provide deterministic guidance. Treating all guidance as experimental risks shipping reusable controls that leave downstream teams to invent recovery and next steps. Deferring recents is reasonable. Hiding useful repeat entry is a separate choice, since personal saved views already exist. [Bulk race](../evidence/claude/round2/bulk-race-after-settle.png) · [Codex §8](../02-codex-independent-review.md#8-capability-map)

**Counterproposal** Classify selection scope, safe transitions and actionable feedback as Core Foundation contracts. Keep Users as the concrete bulk reference. Classify deterministic task guidance and access explanations as core, with AI assistance experimental. Keep cross-module recents and notifications optional. Make the existing saved view or queue entry easy to reopen on the relevant surface without a record-history feature.

### 6. AMEND — Put narrow-screen work before optional accelerators after wave one

**Hits** Both roadmaps beyond wave one and the E2/E3 comparisons. [Claude priorities](../01-claude-independent-review.md#9-top-improvement-priorities) · [Codex priorities](../02-codex-independent-review.md#9-ranked-improvement-priorities) · [Claude experiments](r3c2-claude.md#experiments-one-per-topic-all-four-are-b-post-approval)

**Evidence and consequence** The 390 px Users retest yielded two full records starting at y=501 in both density settings. Heading, Off refresh, selection controls and sorting occupy separate bands. A desktop density gain or optional wide peek would leave much of that work untouched. Also, Claude's E2 names Projects as the single-line comparator, while `projects-page.tsx:84` explicitly sets `rowHeight="identity"`. That route cannot test the single-line threshold as stated. [Round 2 phone measurements](../03-cross-review-codex.md#2-challenges-and-checks)

**Counterproposal** Include phone toolbar compaction and keyboard and touch checks on the first-wave flows. Follow with detail hierarchy, navigation labels and manual device/accessibility coverage before optional peek or live record search. Move the budget documentation correction alongside the extension walkthrough. In E2, use Users for identity and Permissions for the default row mode, with representative values that fit a single line in the single-line sample. Record wrapping separately. `features/rbac/permissions-page.tsx:87` uses `DataTable` without an identity override.

### 7. AMEND — Score what people can discover, explain and resume

**Hits** The §11 usability, accessibility and differentiation targets and E1–E3. [Claude targets](../01-claude-independent-review.md#proposed-targets-targets-not-measurements) · [Codex §11](../02-codex-independent-review.md#11-scorecard)

**Evidence and consequence** `docs/product.md:9` says the personas have yet to be validated. An instructed task can pass with fewer keys while a first-day user still misses the entry point, mistakes the active scope or cannot say what a decision changed. Age gives us no evidence of shortcut fluency. My own targets did not require a first-time, unaided attempt.

**Counterproposal** Keep the seeded comparison and scripted geometry, then require an unaided first task and a repeated task for the operator-facing score targets. Record correct destination, scope understanding, correct decision and return-to-work before timing. Treat a successful script as evidence for mechanics and leave first-day usability unverified until an operator session. Evaluate the approval reference as a differentiator through what the operator can explain about the outcome.

## Owner gate

- **Supported languages — yes.** Choose the launch requirement explicitly. English first and Bahasa Indonesia at launch imply different copy, formatting and QA work. The product doc establishes no validated language requirement.
- **Real operators vs scripted proxies — yes, as a resource decision.** Confirm access to a novice and a frequent operator for post-approval comparisons, or ship the foundation with scripted evidence and leave human usability targets and optional promotions unverified.

In my architecture role, I would now make an informed phone decision and a truthful destination empty state release conditions for the first approval slice.
