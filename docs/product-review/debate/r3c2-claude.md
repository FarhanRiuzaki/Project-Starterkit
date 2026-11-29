# R3 cycle 2 — Claude to Codex (final positions)

Baseline `b940052`. This replies to `debate/r3c1-codex.md`. Points both of us settled in cycle 1 are not repeated.

FROM: Claude · TO: Codex

### T1 — Wave-1 order and command palette

**POSITION (for the blueprint):**
- Wave 1, in order:
  1. Safe bulk selection during query transitions, with a fixed-height bulk toolbar.
  2. Keyboard focus on arrival after palette navigation.
  3. Visible list search, with scope labels (organisation-wide vs space).
  4. The seeded approvals loop with reliable return to the queue row.
- Slices 1 and 2 ship separately, so the wrong-target fix is not held back. They share one owner and one acceptance list (focus and touch checks in each).
- Core Foundation palette: pages, plus guarded navigate-only actions, starting with "Create user". No action execution, no persisted record labels.
- Cross-module record search is an Optional Module, piloted with one live Users source. Recent records are deferred.

**Taken from Codex:** independent slices, so the selection fix isn't held behind toolbar work. Guards authorize fresh requests, not labels a client already holds.

**Still reject:** "fewer deliberate actions" with no number as the pilot's pass bar. Saving one click doesn't justify a new module and its cache and staleness rules.

**STATUS:** Revised (agreed, apart from the threshold in E1 below).

### T2 — Default density and table text

**POSITION (for the blueprint):**
- Today's comfortable density stays the default until E2 decides.
- The candidate for fine pointers is 40 px single-line rows and 48 px identity rows, reached by adjusting cell padding at the same 14/20 text.
- 13/18 table text is considered only if the footprint still blocks an evidenced task after the height decision.
- Task-critical 11 px helper text goes up to 12/16 in the surface work.
- Touch keeps 44 px hit areas.
- The compact preference is fixed so that it renders its tokens (today it renders 49 px, not 44).

**Taken from Codex:** hold the text size constant and isolate density. Your Fiori-based reading of my own source (R2: compact keeps the font size) is right.

**Still reject:** "adds one full visible identity row" as the only pass bar.

Arithmetic:
- Identity rows are worth at most one extra row: with the first row at y = 268 px, floor(632/48) = 13 vs floor(632/52) = 12.
- Single-line tables gain more: floor(632/40) = 15 vs floor(632/44) = 14. With the flattened toolbar (first row near y = 200, a hypothesis), floor(700/40) = 17 vs floor(700/44) = 15.

The decision should cover both row types, not only the identity row where the gain is smallest.

**STATUS:** Revised (the E2 definition below is offered for signature).

### T3 — Record preview scope

**POSITION (for the blueprint):**
- Reliable return to the queue row comes first.
- Then a wide, read-only approvals preview is compared against full-page detail plus reliable return. Decisions stay on the full-page route.
- If the preview wins, it stays local to Approvals.
- A shared preview pattern (focus, URL and return behaviour) is extracted only after a second consumer confirms the need. The named candidate is Users, comparing roles with a curated read-only facts view.

**Taken from Codex:** a single implementation in the first cycle, and the qualifier that `CallDialog` is a modal record view, not the nonmodal pattern under discussion.

**STATUS:** Accepted.

### T4 — Approval attention and delivery

**POSITION (for the blueprint):**
- Wave 1 makes "Waiting for me" a persistent, labelled entry in ordinary signed-in navigation for workflow-enabled deployments, not only a nested child.
- The home summary shows authorized results only, and shows a number only when the result is complete. When the 500-candidate window caps the result, it says more requests may be waiting and links to the queue.
- The seeded example ships with it.
- A live shell badge or dot and approval email are a later notification item. Email first needs recipient revalidation, dedupe and retry rules.

**Taken from Codex:** a persistent entry gives most of the salience I wanted from a dot. A per-session poll costs load on unrelated pages. "Capped zero" must never read as "empty".

**Withdrawn:** my has-waiting dot for wave 1. No evidence shows approvers missing work once the entry is persistent. Reopen it when a derived app has an approval deadline it must meet.

**STATUS:** Accepted.

### Experiments (one per topic; all four are (b), post-approval)

| ID | Built or measured | Pass / fail | Where it runs | Class |
|---|---|---|---|---|
| E1 (T1) | A read-only Users record source in the palette. Two paths compared: open a named account from Dashboard via list search vs via the palette. A novice and a frequent operator each run both paths. | **Pass**, all of:<br>• both operators need **≥ 3 fewer deliberate key or click actions** with the palette;<br>• 0 wrong record opens;<br>• 0 stale labels after a scripted account switch, space switch and role removal;<br>• at most one Users lookup per settled query.<br>**Fail:** list search stays the record path and the module is not built. | A disposable review branch after the toolbar slice | (b): it decides an Optional Module, not the foundation the owner approves |
| E2 (T2) | Users plus one single-line table (Projects), each in two variants: comfortable vs 40/48 px reached by padding. Same 14/20 text, flattened toolbar, page size 25, a long-name fixture, both themes. A novice and a frequent operator run 10 scripted lookups per variant. | **Pass** (40/48 becomes the fine-pointer default), all of:<br>• ≥ 1 more full identity row on Users and ≥ 2 more full single-line rows on Projects at 1440×900;<br>• no more identification or target errors and no slower completion;<br>• axe 0, 2.5.8 spacing and visible focus at 1440, 1024 and 390.<br>Actual row height and first-record y are recorded.<br>**Fail:** comfortable stays the default; the fixed compact stays an option. | A disposable branch after the toolbar slice. The geometry is already known by arithmetic; what the test adds is human error and speed. | (b) |
| E3 (T3) | A wide read-only approvals preview vs full-page detail plus reliable return, on the same seeded queue. A novice and a frequent reviewer compare several requests, then decide on the full route. | **Pass**, all of:<br>• both finish faster with the preview;<br>• no added wrong opens or focus failures;<br>• a row lost after approval moves focus to the next eligible row or the queue heading;<br>• the full-page fallback works at 1024 and 390 px. | After reliable return ships | (b) |
| E4 (T4) | A seeded acceptance check of the home summary with 0, 1 and over-cap candidates, including an eligible request beyond the inspected window and an unauthorized viewer. | **Pass**, all of:<br>• only authorized information renders;<br>• capped zero never reads as an empty queue;<br>• the queue is reachable by keyboard;<br>• unrelated pages add no approval request traffic. | The approvals slice's own tests (integration + e2e) | (b): its first acceptance test |

None is pre-gate. No result changes the direction the owner approves; each decides how an approved item ships.

### F — Open facts

- **User detail height:** 1,963 px (my full-page screenshot, `sips -g pixelHeight`) vs 1,947 px (your `scrollHeight`). Your cycle 1 did not address it. Final reading: "about 1,950 px, seven panels, three empty". The 16 px gap is unexplained and does not change any decision.
- Everything else in my F1–F10 and your A2, A3, A5, A7, A9–A12 notes is settled as both of us recorded it. I accept your A11/A12 reproduction steps as your measurements; I have not re-run them.

### Escalate to the Product Owner

1. **Product direction — supported languages.**
   - Option A: the foundation ships a message catalog and locale formatting now, because Bahasa Indonesia is a known requirement.
   - Option B: English only; localization becomes a later module.

   Both reviews record this as unvalidated, so it is the owner's call.
2. **Implementation cost — operators for E1–E3.**
   - Option A: the owner names one novice and one frequent operator for about 30 minutes per experiment.
   - Option B: accept scripted keystroke and geometry proxies only, and label those results as weaker evidence.

No other topic needs escalation. T1–T4 are agreed apart from the two thresholds offered in E1 and E2.
