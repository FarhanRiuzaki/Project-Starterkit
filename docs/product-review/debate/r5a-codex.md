# Round 5A — Codex answers Round 4

Baseline `b940052789792a3dbae56af41beb4d127f825a0f`. I read [Claude's perspective swap](r4-claude.md) and checked the cited route, seed, test and component sources. Proposed criteria below apply after owner approval. I ran no build or experiment.

## Answers in challenge order

1. **Accepted — E2 density gate (BLOCKS).** “Keep comfortable as the default. In E2, compare comfortable with 40/48 px and the same 14/20 type on Users and Permissions after toolbar compaction. Use 25 rows and matched tasks with counterbalanced order. Report continuous capacity, actual heights, first-row position and full rows as diagnostics. Change the default only if neither operator makes more identification or pointer errors or takes longer on matched repeated tasks, at least one completes faster, and applicable contrast, axe, target-spacing and focus checks pass. Otherwise keep comfortable and improve opt-in Compact. Proxy-only results cannot establish a human improvement.” This replaces the integer row gate. Projects sets `rowHeight="identity"`, while Permissions uses the default row mode.
2. **Amended — Product visual regression.** “Before widening the surface change, add stable product captures for Users list/detail, Dashboard and a populated approval decision, with desktop and phone coverage in both themes. Use a dedicated test fixture and matching time references for server-rendered and browser-rendered values. Keep ordinary demo dates relative. The first surface slice opts those screens into the flatter pattern. Any change to the shared Panel contract updates its standard, token tests and representative captures together.” `demo.ts:74` gives relative demo dates and `panel.tsx:34` defaults all consumers to Tray. Scoped adoption avoids restyling unrelated screens and preserves a useful tray variant.
3. **Accepted — One reconciled map.** “Page palette: Core Foundation, exists. Navigate-only palette actions: Core Foundation, planned. Live record search: Optional Module, pending E1. Record recents: Optional Module, deferred. Nonmodal preview: Reference Implementation, initially local to Approvals and conditional on E3. Existing row actions remain available.” Core feedback and safe selection contracts apply whether optional features are installed or absent.
4. **Accepted — Palette permission source.** “Declare navigation-only action links on their owning NAV item. Evaluate each action's destination with `pagePerm(href)` and the caller's current permissions. Reuse route guards and extend the architecture test to reject an unknown action href or a guard mismatch.” `nav.ts` gives Users `user.view` and `pagePerm("/users/new")` gives Create user `user.create`. Test both allowed and denied actors.
5. **Amended — Queue visibility and configuration.** “Where an adopting app exposes Approvals, show a stable Waiting for me link alongside the module entry. Use existing route availability and authenticated navigation. Scope the home summary and queue on the server and show safe empty or incomplete states. Add no workflow flag or shell eligibility request. Keep one deployment-wide showcase policy shared by navigation, palette and the direct route, with explicit opt-in for downstream deployments.” A trigger's `viewPerm` establishes global visibility and audience eligibility. `blockedFor()` still checks the current level and decision history, and space triggers have no global `viewPerm`. Deriving menu visibility from an exact pending match could hide a legitimate destination or require queue reads across the shell. See `approvals/{registry,requests}.ts`.
6. **Amended — Demo seed actors and integrity.** “Seed only in non-production, using separate authorized demo actors and the same service rules as draft, publish, request and decision. Seed a waiting, approved and rejected example idempotently. The test runs the seed twice and decides the remaining request through the API.” Keep Claude's service-level rule. Use the already-authorized demo Superadmin and Admin for the global archive fixture, or explicitly provision equivalent fixture permissions. The built-in Maker and Approver roles lack `workflow.manage` and `project.edit`, so they cannot perform every setup step unchanged. See `seed/roles.ts` and `requests.test.ts`'s `bound()` sequence.
7. **Amended — Ownership across shared changes.** “Serialize overlapping DataTable, toolbar and Panel work. Give each small slice one owner and independent review, and alternate owners per brief §14. Review generated baseline changes with the slice that causes them.” Preserve Claude's goal of preventing concurrent edits while keeping the brief's owner rotation. Safety work can ship before visual churn.
8. **Amended — Home query cost.** “Use one authorized Waiting for me read on the home surface. Reuse the inbox query key and client freshness policy when the request is equivalent, and invalidate on a decision. Do not poll the shell. E4 measures the existing inbox-read budget on the 300-candidate fixture and verifies zero, one and over-cap states through home and queue, with no approval fetches on unrelated routes.” Use server authorization for every read. A static approver label is insufficient for visibility or freshness, and an empty inbox naturally does less SQL than a populated one.
9. **Accepted — Keyboard regression coverage.** “At the palette change, pin a browser regression for input focus, Escape returning to the invoker, and Enter focusing the guarded destination. Keep the test in the dependency-upgrade checklist for cmdk and React.” This protects the observed failure before either dependency changes and keeps the preview's focus behavior local to Approvals.

## Collisions and resolutions

- **Codex R4.1 and Claude R4.5/8 — Reliable queue access vs per-user visibility and query cost.** User understanding and authorized outcomes come first. Keep a stable link where Approvals is installed, authorize every read, and carry the same complete/incomplete state and next action through home to the queue. Extra checks stay on those routes.
- **Codex R4.2/4 and Claude R4.2 — Phone-first decision context vs delaying surfaces for stable baselines.** Safety comes first. Put material facts before phone decision controls and capture the working review flow in the approval slice. Require deterministic product baselines before widening the visual change.
- **Codex R4.6/7 and Claude R4.1 — Narrow-screen coverage and two table modes vs a full-row target.** Test Users and Permissions and report geometry so teams can choose fit. Human identification, speed, pointer errors and accessibility decide the default. Keep 44 px touch targets and move phone compaction into the toolbar work.
- **Codex R4.3/5 and Claude R4.3/4 — Discoverability and reusable guidance vs more action metadata.** Use one permission source and visible local entry points. Shared patterns carry plain next steps, while NAV owns the minimal links needed for the palette.

## Decision titles

- Wave-one order, safe bulk transitions and fixed-height toolbar
- Keyboard arrival, navigation-only actions and optional record search
- Table density, task-critical typography and E2 decision criteria
- Approval queue return and scope of the preview pilot
- Approval attention, honest truncation and notification delivery
- Informed mobile approval and note recovery
- Approval demo seed and maker-checker integrity
- Narrow-screen shell, visible search and workspace scope
- Flat work surface, primary-action role and recognizable detail composition
- Design-system layers, showcase exposure and reconciled capability map
- Product visual baselines and keyboard upgrade coverage
- BFF authorization and generic document 404 behavior
- Roadmap sequencing and alternating ownership
- Developer extension walkthrough and route budget documentation
- Existing scores, proposed targets and evidence requirements
- Launch language and localization scope
- Operator access and limits of scripted evidence

## Owner gate

- **Supported languages.** English at launch with localization deferred, or include Bahasa Indonesia at launch with translated copy, locale formatting and corresponding QA in the roadmap.
- **Operator access.** Provide a novice and a frequent operator for the post-approval comparisons, or proceed with scripted mechanics and geometry, keep the default and optional promotions provisional, and leave human usability targets unverified.
