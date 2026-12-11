# Shared Editor Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provide reusable history, reliable autosave, field mapping and three-pane editing through the current design system.

**Architecture:** Pure editing state lives in shared/UI helpers; visual components accept data and callbacks with no feature imports. Report and mapping features own their API calls and revisions. Reuse existing Inspector, FieldList, FullScreenEditor and JsonView rather than creating competing primitives.

**Tech Stack:** Existing pinned stack from A; add `@xyflow/react` 13.0.2 to packages/ui and `@dnd-kit/core` 6.3.1 / `@dnd-kit/sortable` 10.0.0 to packages/ui (matching the inspected reference versions). Only the wrapper layer imports these libraries. Install and lock at execution, not planning.

**Spec:** [Approved design](../specs/2026-12-11-shared-builders-design.md), Delivery B; [common delivery gate](2026-12-11-shared-builders.md). Depends on A's stable permission contracts, but uses no domain permission itself.

## Global Constraints

- Pure contracts/helpers live in `packages/shared`; visual primitives live in `packages/ui`; web features do not import sibling features; API modules expose integrations through their `index.ts`.
- English product copy; token-based colors, spacing and motion; existing badges, notices, toasts, filters, tables and shell.
- Below desktop, Data and Settings open through existing accessible overlays; the page itself never overflows horizontally.
- Keep heavy canvas/drag dependencies out of the shell and list-page initial bundles. Every new page stays within the 300 KiB first-load JS budget.
- Components have examples on existing DS pages before feature consumption. Vendored affect files are never edited.

## Review Focus

1. An old save completing after a newer local edit must not show “Saved” (B1).
2. Closing/remounting while saving must not write into a different draft (B1).
3. Removing a mapping via keyboard must not delete text in an input (B3).
4. Changing graph content must preserve manually positioned nodes and focus (B3).
5. A load failure of the deferred canvas must preserve the usable list/form alternative (B4).

## Task 1: B1 — History and serialized autosave

**Files:** Create `packages/shared/src/editor-history.ts`, `packages/shared/src/editor-history.test.ts`, `apps/web/src/lib/client/draft-saver.ts`, `apps/web/src/lib/client/draft-saver.test.ts`. Existing `lib/shared/autosave.ts` remains the compatible `unsaved` helper.

**Interfaces:** `history<T>({limit:100,groupMs:1000})` returns pure `start(value)`, `push(state,value,{key?,at})`, `undo(state)`, `redo(state)` operations with `{past,now,future}`. `createDraftSaver<T>({revision,save:(value:T,revision:number)=>Promise<{revision:number}>,onState})` returns `{push(value),flush():Promise<void>,retry(),dispose()}`. States `saved|waiting|saving|failed|conflict`; `flush` rejects failures/conflicts, never swallows them. Saves debounce 800 ms at caller, previews 400 ms; these are request scheduling, not animation tokens. Each saver is bound to one draft ID.

- [ ] Write tests with controlled promises/fake clocks:
  ```ts
  expect(sentValues).toEqual(['a','c']); // b superseded while a in flight
  expect(state.kind).toBe('waiting'); // a acknowledged while c pending
  expect(history.undo(groupedTyping).now).toEqual(beforeTyping);
  expect(history.redo(undone).now).toEqual(afterTyping);
  expect(conflict.local).toEqual(latestLocal);
  ```
  Include 101st history edit drops oldest, new edit clears redo, rejected flush, retry retains draft, dispose prevents further queued writes, and draft identity change isolates callbacks.
- [ ] Run `cd packages/shared && bunx vitest run src/editor-history.test.ts` and `bun run --filter @starterkit/web test -- draft-saver`; expect missing implementation failures.
- [ ] Implement the pure reducer and single-flight queue. Revision advances only from server acknowledgments. On 409 retain the local document, stop queued writes and expose copy/reload recovery; never retry with a guessed revision. Failed network save remains retryable but cannot automatically claim whether the server committed; retries use revision checks.
- [ ] Run the tests above; expect all ordering/failure cases pass.
- [ ] Run `bun run check`; commit as `feat(editor): add history and revision-aware draft saving`.

## Task 2: B2 — Data-driven editor layout and shared formatting

**Files:** Create `packages/shared/src/data-fields.ts`, `packages/ui/src/ds/editor-layout.tsx`, `packages/ui/src/ds/column-format-fields.tsx`, `packages/ui/src/ds/sortable-list.tsx`, `packages/ui/src/ds/sortable-list-impl.tsx` plus adjacent tests. Modify `packages/ui/{package.json,src/ds/index.ts}`, `apps/web/src/features/ds/component-inventory.ts`, and the existing DS Forms/Data page bodies. Add dependency lock changes with this task.

**Interfaces:** `DataField={key:string;label:string;type:'text'|'number'|'date'|'boolean';sensitive:boolean;currencyField?:string}` and `DataValue=string|number|boolean|null` are pure shared types. UI packages receive a structurally equivalent local view type to avoid introducing ui→shared circular dependencies. `EditorLayout({catalog,canvas,inspector,selectionLabel,readOnly})`; `ColumnFormatFields({value,onChange,disabled,sample})`; `SortableList<T>({items,getKey,onReorder,renderItem,disabled})` with `onReorder(ids:string[])`. Formatting is a discriminated union text/number/date, neutral to any report module.

- [ ] Add DOM tests asserting accessible region names, one reachable inspector per width, read-only suppression, keyboard reorder and explicit move buttons producing the same order as drag. Assert fixed decimal/date format examples and safe handling of an empty numeric input.
- [ ] Run `cd packages/ui && bunx vitest run src/ds/editor-layout.test.ts src/ds/column-format-fields.test.ts src/ds/sortable-list.test.ts`; confirm failures.
- [ ] Build on Inspector/FieldList/FullScreenEditor; keep one state owner and no feature calls. Load drag implementation on demand. Inspector overlays use existing Dialog focus trapping/return and phone behavior. Place reorder target indicators through DS tokens. Reuse `format.ts` for all displayed numbers.
- [ ] Run UI tests, web DS page/inventory tests and a touch/keyboard smoke of DS examples.
- [ ] Run `bun run check`; commit as `feat(ui): add reusable editor layout and formatting controls`.

## Task 3: B3 — Visual field mapping with list parity

**Files:** Create `packages/ui/src/flow/{index,flow-parts,table-node,map-edge,field-map}.tsx/.ts` as appropriate, `flow.css`, adjacent graph/DOM tests; create `packages/ui/src/ds/mapping-list.tsx` and test. Modify package exports, DS Forms examples and architecture dependency rules/fixtures. Reference `packages/ui/src/flow` and `components/field-map` from the inspected sibling only for behavior.

**Interfaces:** `FieldMapGraph={sources:SourceTable[];targets:TargetField[];edges:MapEdge[]}`; sources use stable field keys; targets contain `{path,label,type,required,state:'unmapped'|'mapped'|'fixed'|'auto'|'invalid',example?:string}`. `FieldMap({graph,selected,onSelect,onConnect:(sourceKey,targetPath)=>void,onRemove:(targetPath)=>void,readOnly})`. `MappingList` takes the same target/selection/removal callbacks and a caller-rendered source editor. Graph does not evaluate transforms or call APIs.

- [ ] Add tests asserting fixed/auto/non-leaf targets refuse connections; double-click does not create duplicate mapping; Delete applies only to a selected mapping outside inputs/contenteditable; redraw preserves node positions; zoom/reset changes layout only; list and graph emit identical mapping commands. History undo of removal is tested by a stateful DS fixture using B1.
- [ ] Run `cd packages/ui && bunx vitest run src/flow src/ds/mapping-list.test.ts`; expect missing-component failures.
- [ ] Wrap React Flow only inside `flow/`, translate source styles to current tokens, and render labelled handles with keyboard/list alternatives. Keep pointer drag/zoom state local; do not save layout movement as a business mapping edit. Expose current selection with text, not color alone.
- [ ] Run tests plus reduced-motion/light/dark DS smoke and coarse-pointer target checks.
- [ ] Run `bun run check`; commit as `feat(ui): add accessible field mapping canvas and list`.

## Task 4: B4 — Shared editor acceptance and consumer contract

**Files:** Create `apps/web/tests/e2e/editor-foundations.spec.ts`; modify `apps/web/playwright.config.ts`, DS inventory/page tests, `docs/standards/design-system.md`, `docs/qa.md`. No new DS route.

**Interfaces:** DS fixtures demonstrate B1–B3, an intentionally failed save, stale revision recovery, list fallback and read-only mode. Features C/D import these exact primitives and provide domain-specific catalogs/inspectors.

- [ ] Add failing E2E cases: keyboard add/connect/remove/undo; tab switch preserves selection; failed canvas chunk leaves a working list; focus survives preview refresh; no page overflow at 360/390/834/1440; light/dark contrast; reduced motion suppresses animated travel.
- [ ] Run the new spec on its configured projects before wiring fixtures; expect missing example assertions.
- [ ] Add DS examples and documentation, reusing ChunkBoundary and existing JsonView. Audit dependency imports with architecture tests and ensure no graph dependency enters top-bar/sidebar imports.
- [ ] Run full check, production build, related E2E and bundle budget using the common gate. Update only intentionally changed screenshot baselines after visual inspection, never to hide errors.
- [ ] Commit as `test(ui): verify editor foundations across input modes`; B complete means the shared components work in DS, not that C/D product features exist.
