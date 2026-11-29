# R5C — Claude reviews 04-decision-log.md

**Scope.** I read `04-decision-log.md` (173 lines) in full against `05-final-blueprint.md`. Baseline `b940052`. Line numbers below are 04's.

**Citations I opened to check:**
- `apps/api/src/modules/approvals/tests/integration/requests.test.ts:212` (`expect(page.queries).toBeLessThan(25)`);
- `debate/r3c2-codex.md` T4 (cites "< 25");
- `apps/web/src/lib/shared/nav.ts:30,139` (Users `user.view`; `/users/new` → `user.create`);
- `01-claude-independent-review.md:183,192` (the smallest-prototype anchor and the internal-users line);
- `03-cross-review-codex.md:99` (X3 anchor);
- `apps/web/src/components/shell/palette-dialog.tsx:38`.

## 1. D1–D17

| ID | Result | Note |
|---|---|---|
| D1 | MATCH | |
| D2 | MATCH | The start fixture (Dashboard vs Approvals) is reversible, as 04 line 22 says. |
| D3 | MATCH | 05 §17 E2 already uses Codex's rule. |
| D4 | MATCH | |
| D5 | MISMATCH | Attribution only (§3, E-1). |
| D6 | MATCH | 04 line 56 adopts the below-1280 order. 05 W1-9 says the same. |
| D7 | MISMATCH | Attribution only (§3, E-2). |
| D8 | MATCH | |
| D9 | MISMATCH | **04 line 83:** "Use item/scope and state first, then prioritize facts and the action according to the task. On a consequential decision, D6 places material facts before the control."<br>**05 §7:** "item and scope → one plainly worded state or next step → at most one primary action → facts → history".<br>**I sign Codex's wording as it stands.** 05 will add the D6 exception in step D. |
| D10 | MATCH | |
| D11 | MISMATCH | **04 line 101:** capture "the screens touched in each slice", with "representative deterministic product captures before any shared Panel or token change".<br>**05 W1-3:** all four captures as one unit before W1-4.<br>**I sign Codex's wording as it stands.** 05's W1-3 also has a dependency error: the populated approval decision cannot be captured before the W1-7 seed exists. |
| D12 | MATCH | |
| D13 | MISMATCH | Attribution only (§3, E-3). |
| D14 | MATCH | |
| D15 | MATCH | 05 §15 lists both agents' numeric targets, attributed and labelled as targets. That is not a blended score, so it is compatible with 04 line 137. |
| D16 | MATCH | Options identical. 05 §18 will record Codex's recommendation as 04 line 146 states it ("A if no adopter requires B"). |
| D17 | MATCH | Options identical. 05 §18 will record "Codex recommends A when available" (04 line 155). |

**Counts:** MATCH 12, MISMATCH 5. Every mismatch is resolved by signing Codex's text, or by correcting a stale attribution to me.

## 2. Open items: final signable positions

- **D3.** I sign Codex's rule from 04 line 31:
  - neither operator slower, and neither making more identification or pointer errors, on matched repeated tasks;
  - at least one operator faster;
  - contrast, axe, 2.5.8 and focus pass.

  On a tie, comfortable stays. Status: **Agreed**.
- **D5.** I sign 04 line 47's Codex position:
  - a stable Waiting-for-me link where Approvals is exposed;
  - server-scoped states;
  - one home read that reuses the equivalent inbox query and invalidates on decisions;
  - no shell poll, no flag.

  I withdraw the eligibility-derived visibility and my stale-time proposal. Space triggers have no global `viewPerm` (r5a-codex 5). Status: **Agreed**.
- **D6.** I sign 04 line 56 and line 58 as written:
  - the below-1280 order;
  - validation at 1024 and 390 px with touch and keyboard;
  - note and place kept on a failed submit.

  D6 takes precedence over D9's general order on decision pages. Status: **Agreed**.
- **D7.** I sign 04 line 65: authorized separate demo actors, or explicitly provisioned fixture permissions; no promise that the built-in Maker/Approver can publish and edit (`seed/roles.ts`: Maker `user.view`, `audit.view`). Status: **Agreed**.
- **D9.** I sign 04 line 83 and line 85: scoped adoption on Approval and User detail before any shared default change, plus the D6 exception. Codex's validation ("reading and visual order, clear grouping, at most one branded primary action, palette contrast") is structural enough, so I drop my alternative wording. Status: **Agreed**.
- **D11.** I sign 04 line 101:
  - each slice captures the screens it touches;
  - the full representative set (Users list and detail, Dashboard, populated approval decision) exists before any shared Panel or token change;
  - the time reference is injected in the test fixture for server and browser, and ordinary demo dates stay relative.

  Status: **Agreed**.
- **D13.** I sign 04 line 121: serialize overlapping work, one owner per unit, owners alternate per §14, baseline changes reviewed with the unit that causes them. I withdrew my exception in 05 §12 and §13. Status: **Agreed**; it leaves the owner gate.

Nothing goes to the owner beyond D16 and D17.

## 3. Errors in 04 (with corrections)

- **E-1 (D5, line 47).** "Claude proposes deriving visibility from approver eligibility and using the list's stale time" is superseded: 05 §8 and §13 D5 adopt Codex's stable link.
  - **Correction:** delete that sentence; set status Agreed.
- **E-2 (D7, line 64).** "Claude proposes … the seeded Maker and Approver" is superseded: 05 §12 and §13 D7 adopt the authorized demo actors.
  - **Correction:** say both agree on authorized demo actors or provisioned fixture permissions; set status Agreed.
- **E-3 (D13, lines 118, 120, 122).** Claude's "continuous ownership" and "owner's choice" are withdrawn (05 §12, §13).
  - **Correction:** remove both; set status Agreed.
- **E-4 (D11, line 100).** "Claude proposes adding fixed-clock Users list/detail and Dashboard baselines with the first visual slice" describes my r5a position, which 05 §13 D11 replaced with Codex's fixture approach.
  - **Correction:** mark it superseded; set status Agreed.
- **E-5 (line 166).** "The permission-filtered palette also deduplicates destinations" cites `r3c1-claude` F10 and `r3c1-codex` F. Neither file says this.
  - The source is `palette-dialog.tsx:38`, which drops a child whose `href` equals its parent's (`.filter((c) => c.href !== n.href)`).
  - **Correction:** cite that line and narrow the wording to "omits child links that repeat the parent's href".
- **E-6 (statuses).** D3 (line 32), D6 (line 59) and D9 (line 86) are marked "Open for step C", but their decision text already matches 05 once my signatures above apply.
  - **Correction:** set each to Agreed.

No mislabelled measured/target/UNVERIFIED items found. All required fields are present for each D (initial positions, disagreement and evidence, alternatives and decision, rationale and risk, validation, status). §16 sections are 05's job, not the log's.

## 4. What the owner could misread

Seven "Open for step C" statuses (D3, D5, D6, D7, D9, D11, D13) read as seven unresolved disputes. After step D only D16 and D17 remain.

**Fix:** a one-line status summary under the header: "Agreed: D1–D15. Owner decides: D16, D17."

## 5. Sign-off

I sign `docs/product-review/04-decision-log.md` once items E-1, E-2, E-3, E-4, E-5 and E-6 and the §4 status line are applied.

**My own step-D changes to 05, for transparency:**
- §7 and §10: add the D6 exception to the composition order.
- §16: W1-3 becomes per-slice captures, with the full set before W2-2 and the approval capture after W1-7.
- §18: Codex's D16 and D17 recommendations as 04 states them.
- §13: D6, D9 and D13 to Agreed.
