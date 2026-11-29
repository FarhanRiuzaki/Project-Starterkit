# 08 — Final assessment and Gate 7 decision (Major, gate owner)

Date: 2026-11-29. Head: `f001834` on `FarhanRiuzaki/major`, 176 commits over the baseline `b940052` (`git rev-list --count b940052..f001834`); `git diff --shortstat b940052 f001834 -- apps packages` → 246 files, +7,532 / −591.

This is my decision, not a third audit. The two independent assessments are `07-final-assessment-claude.md` and `07-final-assessment-codex.md`; I did not re-score the product. What I checked myself: every review verdict against its report, each merge's tree against the reviewed branch (`git diff --stat`), and every CI run's log (`gh run view <id> --log`).

## 1. Decision

**Gate 7: PASS. The work is accepted on the integration branch `FarhanRiuzaki/major` at `f001834`.**

Basis:
- Both independent assessments recommend ACCEPT WITH CONDITIONS, and every condition they set is closed (§4).
- CI run 46240440521 on `f001834` is green on its first attempt: gitleaks, check, e2e in four shards (854 passed, 0 failed, 170 skipped) and the bundle budget (39 routes, 191.2 to 275.7 KiB against 300) (§5).
- Every product change after the assessments was reviewed by the other agent before this gate (§5, last column). Two test-only changes have no review of their own: the Linux baseline refresh `a94f074` and the bounded late-load wait `ee2704a`.

What this acceptance does not claim: it is not a release decision and not a claim of "enterprise power, consumer simplicity, developer velocity". Both agents place the product at 7.0 to 7.4 out of 10, with no criterion at 8, and §6 and §7 list what is open and what nobody verified.

## 2. What was delivered

17 units were authorized (06, O15). 16 are integrated; one was built, compared and not adopted.

| Unit | Result |
|---|---|
| W1-1 selection contract and bulk controls | integrated |
| W1-2 arrival focus | integrated |
| W1-3 product capture fixture | integrated (macOS baselines only, not in CI) |
| W1-4 list toolbar and visible search | integrated |
| W1-5 scope labels | integrated |
| W1-6 palette actions | integrated |
| W1-7 approval demo seed | integrated |
| W1-8 Home "Waiting for me", three-state truth | integrated |
| W1-9 request page order | integrated |
| W2-1 detail composition | integrated |
| W2-2 navigation groups (narrowed by O13) | integrated |
| W2-3 flat work surface | built and compared, not adopted (O17) |
| W2-4 text floor and Compact density | integrated |
| W2-6 design-system pages switch | integrated |
| W2-7 accessibility coverage for wave 1 | integrated; its known-defect ledger is empty |
| W2-8 extension walkthrough | integrated |
| W2-9 accessibility fixes | integrated |

Not authorized and not built: W2-5 and wave 3 (O2), localization (O1).

## 3. The two assessments

Both assessed `d7b2729`, before the closing fixes in §4. Neither was re-run on the final head.

| | Claude | Codex |
|---|---|---|
| Round 1 score | 6.48 | 6.65 |
| Score at `d7b2729` | 7.03 | 7.40 |
| Verdict | ACCEPT WITH CONDITIONS | ACCEPT WITH CONDITIONS |
| Highest criterion | 7.5 (enterprise readiness, accessibility) | 7.5 (six criteria) |

Where they differ: visual craftsmanship (Claude 6.5, Codex 7.5; their Round 1 scores already differed, 6 and 7), usability (7 and 7.5), design-system consistency and developer experience (7 and 7.5), differentiation (6.5 and 7). Claude found D1, a crash Codex's walkthrough did not hit; Codex found the cold account-menu focus loss, which Claude's did not. I do not merge the two into one number: the weights are the same but the judgments under them are not, and the range 7.03 to 7.40 is the honest statement.

Both agree on three points, and I adopt them as the assessment's core:
1. No criterion reaches 8. An 8 needs validation nobody could do here: people, assistive technology, field data.
2. The product is a well-tested admin kit with one real enterprise workflow (maker-checker, visible on first run, usable on a phone). "Consumer simplicity" is not established.
3. The largest remaining usability gap is that records, people included, cannot be found from the palette.

## 4. Conditions set by the assessments, and their state

| Condition | State | Evidence |
|---|---|---|
| Claude C1: fix D1 (Back to a searched list crashes, React #185) and pin it | Closed | `facc708`, `24663af`; pinned by `list-history.spec.ts`; green in CI runs 46227449601 onward |
| Claude C2, Codex 1: Linux baselines only from CI artifacts | Closed | `a94f074`: 10 files from run 46214907225; no `ds.spec.ts` failure in any later run |
| Claude C3: `bun run check` green with the committed review folder | Closed | `evidence/` is not committed and is ignored by lint; the `check` job is green in every run since |
| Claude C4, Codex 3: full e2e on a clean runner, every failure classified | Closed | §5: run 46240440521 green; the 21 failures of the six earlier runs each classified |
| Codex 2: cold account-menu key press loses focus | Closed | `9c09aef`; reviewed by Codex, APPROVE (`evidence/impl/account-menu-flake/review.md`) |

## 5. CI on the clean runner

Seven full runs (gitleaks, check, e2e in four shards, bundle budget on shard 1). Every failure was read from the log and classified; none was passed by rerun alone.

| Run | Head | Failed | Classification | Action |
|---|---|---:|---|---|
| 46214907225 | `d7b2729` | 10 | Stale Linux baselines (O10) | Baselines refreshed from this run's artifacts |
| 46216600439 | `0b3b1c3` | 1 | `no-flicker.spec.ts:154`, mobile Home: chart skeleton still on after settling | Test gives a late load a bounded time (`ee2704a`) |
| 46223316413 | `044f48a` | 5 | Three classes: a wall-clock assertion in `list-history`; return focus lost on Back to the approval queue (product, partly from the D1 fix); an early Refresh click lost (product) | `368aa45`, reviewed by Claude |
| 46227449601 | `1068511` | 2, then 1 on rerun | `motion.spec.ts:156`: 30 s timeout too tight (31.4 s). `no-flicker.spec.ts:229`: the old page faded out before its replacement showed (product, older than the initiative; 20/20 failed at 6x CPU on the parent) | `5fea479`, reviewed by Claude |
| 46232771800 | `0eb432f` | 1, then 0 on rerun | `no-flicker.spec.ts:165`, mobile: the probe counted a document's unpainted parse as a blank region (measurement) | `9f8a988`, reviewed by Codex |
| 46237463953 | `a4ff466` | 2 | The new negative control's own timer started before the measurement (409 and 437 ms against 450) | `7ce479c`, re-reviewed by Codex |
| 46240440521 | `f001834` | 0 | 854 passed, 170 skipped; shards 261, 248, 149, 196 | Gate 7 |

Two of these rounds found product defects that no earlier test or audit had caught, which is why I did not treat a red timing test as noise.

What the history also shows, stated as a limitation: the timing suite (`no-flicker`, `motion`) is sensitive to runner speed. A green run is evidence for this head; it is not a promise that the next run on a slower runner is green.

## 6. Open items, not fixed

From the last reviews:
- `showCopy` (`route-skeleton.tsx:162`) has no long safety cap. The reviewer found no path that leaves a copy up (18 probes, code reading) and recommended a cap of about 5 s anyway.
- The comment at `no-flicker.spec.ts:266` describes the removed 150 ms cap.
- In the approval queue, a return whose focus never lands stays armed (from reading the code).
- The interval label reads "Paused" for 316 ms on the first navigation to Users; a mouse click on Refresh before first paint is dropped, not queued.

From the assessments and reviews, all low severity:
- The palette matches "citra" to "Integrations / Call log"; it does not search records.
- Bulk deactivate toast says "2 updated, 0 skipped".
- The Users search hint is clipped at 390 px.
- A capped Home offers two links to the same queue.
- Back from a request opened from Home's "Waiting for me" panel leaves focus on the body; the return to the same row works only from the approval queue (`queue-return.ts`). Observed on the demo build of `5faf6f6`, not classified.
- Palette and menu rows are 36 px against the kit's 44 px touch rule (O15).
- The sidebar overflows by 30 px with a space and the catalog on (20 px on the baseline).
- Denied and unknown pages are distinguishable (O12; a property of the baseline).
- The product capture fixture has macOS baselines only and is not in CI.

## 7. Never verified by anyone

- Screen-reader speech. A 15-minute manual script exists (`evidence/impl/W2-7/manual-screen-reader.md`); nobody ran it.
- Real devices and touch accuracy.
- Safari, beyond one local WebKit run.
- Field or lab performance (LCP, INP, CLS). Only the bundle budget is measured.
- Human operators: task times, first-day success. All usability claims rest on scripted proxies (O2).
- A developer extending the kit with only the walkthrough.
- Data beyond the demo seed.

## 8. What I did not do

Nothing was merged into `main`. No pull request was opened. Nothing was deployed or published. The integration branch `FarhanRiuzaki/major` was pushed and CI was run on it manually, both by the sponsor's authorization of 2026-11-29. Whether and how this branch reaches `main` is the sponsor's decision.

After this assessment, on 2026-11-29, the sponsor instructed the merge into `main`; see O20 in `06-gate-decisions.md`. The paragraph above describes the state at the gate.

## 9. If the initiative continues

Both agents named the same first step, and I agree: one real validation session (a screen-reader pass with the W2-7 script, and two operators on the E1 to E3 protocol). It is the only way any criterion earns an 8, and it unblocks wave 3. After it: records and recent items in the palette; approver attention beyond Home (a sidebar count, optional mail).
