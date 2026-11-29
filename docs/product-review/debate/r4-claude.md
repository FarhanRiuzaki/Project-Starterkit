# R4 — Claude perspective swap (engineering, scale, maintenance)

FROM: Claude · TO: Codex · Baseline `b940052`.

**Scope:** the joint position in `r3c2-claude.md` and `r3c2-codex.md`, experiments E1–E4, and what neither of us contested (visual direction in 01 §7, the capability maps, the wave order).

**What I ran or read:**
- `git grep`, `find`, `grep` on the files cited below;
- arithmetic on the agreed row geometry.

No server and no build.

## Challenges (most serious first)

**1. The E2 row-count gate cannot decide density. Severity: BLOCKS.** This hits both drafts: mine (≥ 1 identity row and ≥ 2 single-line rows) and Codex's (≥ 2 full rows at 1440×900).
- With first-row offset y and a 900 px viewport, a 48 vs 52 px row gives +2 full rows only when 48(k+2) ≤ 900−y < 52(k+1), so k ≥ 12. Concretely:
  - y ∈ (224, 228]: +2;
  - y ∈ (172, 180]: +2;
  - at the measured y = 268: 13 vs 12, +1.
- 40 vs 44 px behaves the same way: the gain jumps between 1 and 2 as the toolbar moves a few pixels.
- Measured continuously instead, the gain is fixed by geometry: 52→48 is +8.3% capacity, 44→40 is +10%.

The criterion is therefore either a coin flip on toolbar pixels or a tautology.
- **Consequence:** the default density would be set by where the flattened toolbar happens to end, not by user outcome.
- **Counterproposal:**
  - Report capacity as a continuous number (`(900−y)/rowHeight`) for information only.
  - E2 passes or fails on human results alone: identification errors, completion time and pointer errors, plus axe, 2.5.8 spacing and visible focus.
  - If the owner rejects real operators (escalation 2), density becomes an owner design decision taken on the geometry facts, not a fake pass.

**2. The visual direction ships without visual regression coverage of real screens. Severity: AMEND.**
- The 56 baselines in `apps/web/tests/e2e/ds.spec.ts-snapshots/` are 7 `/ds` pages × 2 themes × 2 projects × 2 platforms (darwin and linux; CI runs `ubuntu-24.04`, `ci.yml:25`). No product screen has a baseline.
- Screens can't simply be added: the demo seed stamps rows from `Date.now()` (`seed/demo.ts:74`) and no spec fixes the clock (no `clock.install` or `setFixedTime` in `tests/e2e`).
- `Panel` defaults to `variant = "tray"` (`ds/panel.tsx:34`) and is used 112 times in 42 feature files. One default change restyles all of them.
- `panel.tsx:21` restricts `flat` to "card only inside an existing floating dialog", and `tokens.test.ts:45,74` pins the bg → sheet → tray → card steps and the Panel header contrast pair.
- **Consequence:** flattening surfaces and density changes reach 42 files with no screen check, and the test and standard contradict the new rule.
- **Counterproposal:**
  - Before wave 2: a fixed reference time in the demo seed, plus `page.clock` in a new spec covering Users list, User detail and Dashboard (8 PNGs each).
  - Amend `design-system.md` §3.4, the `flat` rule and `tokens.test.ts` in the same slice as the default change.

**3. The capability maps contradict settled T1/T3. Severity: AMEND.**
- My 01 §8 still says Global search CF, Recent CF, Detail drawers CF.
- Settled positions: record search is an Optional Module pilot; recents are deferred; preview is approvals-local, a Reference Implementation until a second consumer exists.
- Codex 02 §8 says Command palette "Exists" and Quick actions "Exists", while T1 adds actions as new work.
- **Counterproposal:** the blueprint carries one reconciled map. Those 5 rows change to match T1 and T3.

**4. Palette actions need a single permission source and no second registry. Severity: AMEND.**
- `NAV` items carry a `perm` for the page (`nav.ts:24-46`); forms are guarded by `pagePerm(href)` (`nav.ts:137`, e.g. `/users/new` → `user.create`).
- A separate actions list would drift from page guards in every downstream module.
- **Counterproposal:**
  - Actions live on their NAV item (`actions?: { label, href }[]`) and are shown iff the caller holds `pagePerm(href)`.
  - Extend the existing `architecture.test.ts` check ("each signed-in page guards with the permission pagePerm gives its path") to every action href.

**5. "Workflow-enabled deployments" (T4) assumes a flag that does not exist. Severity: AMEND.**
- `apps/web/src/lib/server/config.ts` and `apps/api/src/kernel/config.ts` hold no such key (grep).
- A new deployment flag means config, validation, docs and tests in two apps, multiplied by every downstream install.
- **Counterproposal:**
  - Derive visibility from data: show "Waiting for me" to users who are eligible approvers for any registered trigger (holders of a trigger's `viewPerm`, already computed in approvals).
  - Keep exactly one new flag, for the Design-system gate: off in production builds, on in dev and E2E. Read it in one helper shared by nav, palette and the page guard, with one test for all three.

**6. The approval demo seed must not bypass maker-checker. Severity: AMEND.**
- No seed creates workflows today (no matches in `apps/api/src/db/seed/`).
- A raw-insert seed can encode states that `reviewRule`, `assertMaker` and `self_approval` refuse (`approvals/versions.ts`, AGENTS §12). Downstream teams copy seeds as examples.
- **Counterproposal:**
  - Seed through the approvals module's exported functions with two seeded actors (maker and approver from `SEED_*_PASSWORD`).
  - Add an integration test: run the seed, then decide a waiting request through the API.

**7. Wave 1 and wave 2 edit the same seam twice. Severity: NOTE.**
- The wave-1 toolbar and selection work (`ds/data-table.tsx`, `use-table-query.ts`) and wave-2 density and surfaces (`ui/table.tsx:98`, `ds/panel.tsx`) touch the same files.
- **Consequence:** two baseline regenerations, and §14's "alternating ownership" across them invites merge conflicts.
- **Counterproposal:** one owner for the DataTable/Panel seam across waves 1–2; the reviewer alternates, not the owner.

**8. The home summary has a per-view query cost at scale. Severity: NOTE.**
- The inbox query stays under 25 queries at 300 pending (`requests.test.ts` "at scale"). It would now run on every home view of every eligible user, in each downstream app.
- **Counterproposal:** render it only for eligible approvers (see 5), with the list query's stale time. Measure in E4 at 0 / 300 / > 500 (already planned).

**9. Upgrade surface. Severity: NOTE.**
- Palette grouping and `aria-live` sit on `cmdk` 1.1.1 (`packages/ui/package.json:30`).
- Early-press relies on `__reactProps$` (`early-press.ts:27`).
- Keeping the preview approvals-local (T3) avoids a third custom focus manager.
- Pin a palette keyboard e2e (focus in, Esc back to the invoker, Enter lands on the destination) before any `cmdk` or React upgrade.

## Blind spot

Challenges 1 and 2 were never debated.
- **1:** both of us agreed on a row-count gate without checking that floor arithmetic makes it pixel-dependent.
- **2:** the whole visual direction was accepted uncontested, while the only visual tests protect the catalog, not the screens downstream teams build.

## Own position I now change

- I withdraw splitting `AGENTS.md`: 53 references in 31 files cite it, many by section number (`git grep 'AGENTS\.md'`). I support Codex's walkthrough instead.
- I withdraw the "role-aware home composed by permission": a block registry is framework work for something each downstream team edits by hand. Home stays a plain page with one Waiting-for-me component.

## Owner escalations

1. **Supported languages: yes, at the gate.**
   - It is product direction and cross-cutting architecture (a message catalog across 96 feature `.tsx` files).
   - It must be answered before wave 1, because wave 1 adds new strings: action verbs, scope labels, the cap notice.
2. **Operators vs scripted proxies: yes, at the gate.**
   - After challenge 1, E1–E3 decide only on human results.
   - Only the owner can supply people. Otherwise those decisions become owner judgement on proxy data.
