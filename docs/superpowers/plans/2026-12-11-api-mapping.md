# OpenAPI Field Mapping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver space-owned visual field mappings with validated previews, reviewed versions, explicit non-production test requests and a reusable authorized execution API.

**Architecture:** Mappings owns source registrations, specs and version lifecycle. Integrations owns connector bindings, version-checked transport and scoped call evidence. Both views use B's shared editor/history; A supplies scoped access. Source providers remain in their owning modules.

**Tech Stack:** Existing pinned stack from A/B/C; no additional runtime dependency. Reuse existing integrations transport, condition helpers, shared number/date helpers and DS JsonView.

**Spec:** [Approved design](../specs/2026-12-11-shared-builders-design.md), Delivery D; [common gate](2026-12-11-shared-builders.md). Execute after A/B; C preceding it establishes the final provider field metadata and operational patterns.

## Global Constraints

- Do not duplicate connector secrets, authentication, egress checks, transport or call logging.
- Global `integration.view` or `integration.debug` alone must not expose a scoped call, its existence, counts, exports or payloads.
- Preview builds and validates a payload locally on the API without external side effects.
- Production execution is exposed through the owning module's authorized business action, never triggered by saving, previewing or publishing a mapping.
- English product copy; token-based colors, spacing and motion; existing badges, notices, toasts, filters, tables and shell.
- Preserve existing workflow/connector behavior; retain maker-checker and explicit override rules for mapping publication.
- All new space-owned tables use forced RLS and `withSpace`; contracts stay within the existing 64 KB request body limit.

## Review Focus

1. Connector publication between preview and send must not change the actual request schema/version (D2/D3).
2. Removing a source field or changing operation must identify affected mappings and permit undo (D1/D4).
3. Scoping only call detail but forgetting counts/search/export leaks another space's activity (D2).
4. Combining multiple transformed fields must preserve transform order and money precision, including negative and missing values (D1).
5. Repeated clicks, browser retries or a lost reply must not create duplicate production mutations (D3).

## Task 1: D1 — Source registry, mapping contracts and pure payload builder

**Files:** Create `packages/shared/src/{mapping,mapping-transforms}.ts`, `packages/shared/src/contracts/mappings.ts`, adjacent pure tests; `apps/api/src/modules/mappings/{registry,sources,index}.ts`, `modules/spaces/mapping-source.ts`, mapping unit tests. Register providers at API/worker composition through public exports.

**Interfaces:** `MappingSourceProvider={key:string;version:number;label:string;fields:readonly DataField[];authorize(tx:InTx,scope:{spaceId:string;userId:string},subjectId:string):Promise<boolean>;sample(tx:InTx,scope,subjectId:string):Promise<Record<string,DataValue>>}`. `registerMappingSources(defs)` rejects conflicting registrations. Initial `spaces.member@1` requires current actor membership and a target member of the same space; returns display name, username, active and joined role labels. No email/credentials default source fields.

`MappingSpec={schemaVersion:1,source:{key,version},operation:{bindingId,connectorVersionId,operationKey,schemaHash},fields:Record<TargetPath,ValueSource>,lookups:LookupTable[]}`. ValueSource is field `{key,transforms}`, constant typed DataValue, template token list (literal/field with transforms), or lookup `{table,key:field|constant,fallback?}`. Maximum 300 targets, 20 transforms per field, 20 lookup tables × 500 rows; whole spec ≤64 KB. Do not include account-specific variants. Paths are declared nested object leaves only; forbid `__proto__`, `prototype`, `constructor`, dynamic segments and arrays in v1. Required array fields make an operation unsupported with an actionable error.

`buildPayload(spec,sourceValues,operationFields): {ok:true,payload,trace:FieldTrace[]}|{ok:false,problems:{path,code,message}[]}` is pure. FieldTrace reports source refs and masked sample values, never secrets. Transforms: trim/upper/lower, left/right pad/truncate (width 1–200), default-if-null-or-empty, date pattern/timezone, money minor/major (0–4 decimals), abs. Money input carries declared currency/exponent; use BigInt/decimal strings and half-up rounding, never binary floating-point conversion. Defaults do not replace false or zero. Missing field is different from explicit null. No JS/SQL interpolation.

- [ ] Write failing pure tests:
  ```ts
  expect(build(valid).payload).toEqual({ person: { name: 'ALICE' } });
  expect(build(missingRequired).problems[0].path).toBe('person.name');
  expect(major('900719925474099301', 2, 2)).toBe('9007199254740993.01');
  expect(defaultValue(0, 'fallback')).toBe(0);
  expect(parseTarget('__proto__.polluted').ok).toBe(false);
  ```
  Include negative money, currency exponents 0/3, null/blank, lookup miss/fallback, duplicated lookup keys, multi-field templates, max length, Unicode truncation by code point, invalid dates and unknown transforms.
- [ ] Run `cd packages/shared && bunx vitest run src/mapping.test.ts src/mapping-transforms.test.ts`; expect missing implementation failures.
- [ ] Implement structured tokens and typed validation; keep decimal precision and explicit date timezone (default app timezone) in the spec. Return all bounded field problems, capped at 100. Add source registry/roster adapter with permission tests and public module exports.
- [ ] Run shared and API source tests; ensure sample cannot fetch another space's user or an inactive/removed source record. Source version mismatch is a blocking error, not a best-effort substitute.
- [ ] Run `bun run check`; commit as `feat(mappings): add source contracts and typed payload transforms`.

## Task 2: D2 — Authorized connector bindings and scoped evidence

**Files:** Modify `modules/integrations/{schema,service,call-log,controller,index}.ts`, `packages/shared/src/contracts/integrations.ts`; create `modules/integrations/space-bindings.ts` and `tests/integration/{space-bindings,scoped-call-log}.test.ts`, next sequential migrations and RLS; modify architecture ownership/RLS allowlists with reason and negative fixtures.

**Interfaces:** `connector_space_bindings` stores space, connector, allowed operation keys, allowed dev/prod modes, enabled flag and creator; foreign keys restrict deleting a referenced live binding. `GET/POST /v1/spaces/:spaceId/integration-bindings` and `PATCH/DELETE /v1/spaces/:spaceId/integration-bindings/:id` use A2's guard `{space:'member.manage',requireApp:'integration.manage'}` for mutations; the read route permits mapping.view and returns sanitized operation metadata only. Schema metadata reads never return secrets or fixed values sourced from secrets. Bindings default dev-only and require explicit production enablement by the integration administrator.

Extend call metadata/rows with nullable `spaceId`, `mappingId`, `mappingVersionId` and origin references; only spaceId is nullable scope. Existing global rows stay null and follow old access. `callBoundOperation({ctx,spaceId,bindingId,expectedConnectorVersionId,expectedSchemaHash,environment,operationKey,body,origin,idempotencyKey})` validates binding/current access, locks and captures exactly the expected published connector version and environment, then invokes transport with that captured spec. It never rereads a different “live” spec after validation. Global callOperation remains compatible.

`withCallScope(ctx,fn)` sets permitted space IDs and applies the additional mapping-view predicate to every scoped call query, including aggregates, pagination totals, facets, detail, full payload, retry/reference links and exports. RLS policy `space_or_global(space_id)` is explicit for the mixed call table. Writes/purges and encryption AAD are updated without breaking legacy encrypted full calls. An unknown/deleted mapping reference does not erase origin space or make a call global.

- [ ] Add failing IDOR/RLS tests: integration.view/debug without membership sees zero scoped calls/counts and 404 detail; unrelated member cannot read another mapping; matching member plus required integration access sees masked evidence; full access additionally needs debug. Binding reads reveal no secrets; revocation after preview denies send; changed schema returns 409 before any transport invocation; global call behavior unchanged.
- [ ] Run `cd apps/api && bun test src/modules/integrations/tests/integration/space-bindings.test.ts src/modules/integrations/tests/integration/scoped-call-log.test.ts`; expect failures.
- [ ] Implement scoped bindings and captured version execution; use A's guard composition for combined permissions instead of ad-hoc handler authorization. Refactor all call-log queries through the scope helper; document and test the mixed-table RLS allowance. Synchronous reads and async log writers use the captured authorized space; never drop scope when a source record is removed.
- [ ] Run integration transport/call-log/egress tests plus new suites, BFF export tests and architecture guards. Regenerate docs/contracts.
- [ ] Run `bun run check`; commit as `feat(integrations): bind operations to spaces and protect call evidence`.

## Task 3: D3 — Mapping persistence, review, preview and execution API

**Files:** Create `modules/mappings/{schema,service,controller,rules,execution,notifications}.ts`, integration tests `versions.test.ts`, `preview.test.ts`, `execution.test.ts`, `requests.test.ts`; add migrations/registry/worker/permission/audit/schema-doc entries. Use existing maker-checker helpers from approvals' public API.

**Interfaces:** Tables `mappings`, `mapping_versions` (draft/in_review/published/retired, revision CAS, frozen source/operation refs), `mapping_executions` (space,version,source subject,actor,environment,idempotency key,input hash,status,call ref,created/finished timestamps). Execution states queued/running/succeeded/failed/unknown; unique key scoped to mapping+caller+idempotency key. Payload snapshots, if retained, are encrypted and subject to existing call-log retention/debug policy; routine execution metadata has no raw sensitive fields.

Scoped permissions `mapping.view`, `mapping.edit`, `mapping.publish`, `mapping.test`; non-view implies view. No default grant to existing non-Superadmin roles. Register these literal suffixes under `/v1/spaces/:spaceId/mappings` in the endpoint table: GET `/sources` (paged registry), GET/POST `/` (list/create), GET/PATCH `/:id` (detail/archive), POST `/:id/draft`, GET/PATCH/DELETE `/:id/versions/:versionId` (read/save/discard), POST `/:id/versions/:versionId/submit`, POST `/:id/versions/:versionId/review/approve`, POST `/:id/versions/:versionId/review/reject`, POST `/:id/versions/:versionId/preview`, POST `/:id/versions/:versionId/test`, GET `/:id/executions`, GET `/:id/executions/:executionId`. Normalize collection routes without a trailing slash. Reads and stored preview need view; writes/discard/submit/unsaved preview need edit; review needs publish; test needs test. No generic production execute route.

`previewMapping(ctx:Ctx,versionId:string,input:{revision:number;spec?:MappingSpec;subjectId:string}):Promise<MappingPreviewDto>` builds a redacted payload/trace without calling any transport. Stored preview requires view, unsaved preview edit. `runMapping(tx:InTx,ctx:Ctx,input:{spaceId:string;mappingId:string;subjectId:string;idempotencyKey:string;origin:CallOrigin;environment:'dev'|'prod'}):Promise<ExecutionDto>` is exported for owner-module business actions; caller authorization is followed by provider authorization and binding checks. It creates the execution and enqueues the job within the caller's transaction, returning a queued DTO; no network call occurs inside that transaction. It does not trust client-supplied source values. HTTP test route forces dev mode and mapping.test, opens its own scoped transaction, and only accepts a published version. The owner module supplies/records its own business-action permission before calling runMapping; fixture module tests that boundary.

- [ ] Add failing tests for draft conflicts, reviewer≠maker, existing explicit override reason, incompatible source/connector schema, unknown subject, preview causing zero network calls, test rejecting production mode, same idempotency key same input returning the original execution, changed input 409, concurrent click one transport call, lost reply → unknown with no automatic mutation retry.
- [ ] Run new mapping API suites; expect missing route/contract/engine failures.
- [ ] Implement lifecycle and mapping notifications through existing hub; snapshot review spec/references and validate again on publication/execution. Queue execution with the business record and execution ID atomically when appropriate; worker rechecks current actor/provider/binding access. Before external mutation, durably mark the attempt; a crashed worker after dispatch becomes unknown unless the provider supports a verified idempotency/status mechanism. Never replay an uncertain external mutation just because pg-boss retried the handler. GET/read operations retain transport's current safe retry policy.
- [ ] Run mapping suites, module-load tests, guards/CSRF, RLS, egress/call-log and notification tests. Test a fixture owning module's unauthorized business action stops before execution registration. Demonstrate published member-source mapping with a local test connector only.
- [ ] Run `bun run api:schemas` and `bun run check`; commit as `feat(mappings): add reviewed mappings and safe execution lifecycle`.

## Task 4: D4 — Visual mapping editor and connector administration

**Files:** Create `apps/web/src/features/mappings/{mappings-page,mapping-editor,source-inspector,preview-panel,execution-page,use-mappings,mapping-model,shapes}.tsx/.ts` with tests and thin routes under `spaces/[spaceId]/mappings`; add integration-binding UI under `features/integrations`; modify nav/query/prefs/DS categories. Reuse B FieldMap, MappingList, EditorLayout, history/saver and existing JsonView, ReviewPanel and confirm dialogs.

**Interfaces:** Editor state is one MappingSpec for map and list. `connectField(spec,sourceKey,targetPath):MappingEdit` preserves existing transforms; connecting a second source converts to ordered template tokens with a visible explanation/undo. `changeOperation(spec,next):{next:MappingSpec;invalidated:string[]}` requires confirmation listing invalidated targets; apply via history once. Inspector edits typed transforms/lookup/template tokens, not unparsed magic strings.

- [ ] Add failing tests for map/list parity, required fields, fixed/auto targets, combine-fields template, invalidation confirmation/cancel, undo restores removed mapping, keyboard/touch, source sample refresh, masked readable/JSON views and 409 recovery preserving local edits. Assert “Send test request” names dev destination, is separate from preview, and has pending state preventing duplicate presses.
- [ ] Run new web mapping tests; expect missing controls/state behaviors.
- [ ] Implement through shared DS; add the binding screen for authorized integration admins with production-enable action explicitly confirmed. Reuse existing connector operations UI without copying it into mappings. Lists have saved views/columns and scoped empty/error states. Keep graph deferred, list available if graph load fails; client preview requests cancel/ignore obsolete responses. Use SSE notification invalidation for review/finish status, no permanent 15-second interval.
- [ ] Run web/E2E from source sample to published mapping to explicit dev test and scoped call evidence. Verify two-space users, no-secret JSON, revoked rights, changed connector schema, keyboard/list flows, responsive light/dark/reduced motion and first-load budget.
- [ ] Run common gate; commit as `feat(web): build visual API mapping and test flows`.

## Task 5: D5 — Registration documentation and end-to-end acceptance

**Files:** Add `docs/standards/module-data-providers.md`; update README, architecture/API/design/backlog/QA; add `apps/web/tests/e2e/mappings.spec.ts`, API execution fixture and e2e project configuration.

**Interfaces:** Document exact registerMappingSources/runMapping/binding contracts and a minimal owner-module example using its guard, public API and stable idempotency key. Document report provider separately in the same guide, with no sibling-feature imports and no claiming source/transport exactly-once semantics.

- [ ] Add an end-to-end test where authorized A can map/test its member, B cannot read its mapping/preview/call counts, retry of same test returns same record, stale schema blocks transport, and a denied fixture business action creates no execution.
- [ ] Run the new E2E/fixture before completing registration docs/wiring; any missing wiring should fail visibly.
- [ ] Finish module composition, seed/local demo, migration docs, mapping artifact/retention policy and permission guidance. Demo seed creates no production binding or external call. Record tests proving existing global connectors and global projects continue working.
- [ ] Run full check, production build, related E2E/budget, populated upgrade and OrbStack port-3000 smoke. No automatic production API mutation; local fixture transport proves the request flow.
- [ ] Commit as `docs(mappings): verify reusable mapping execution and module adapters`; mark program complete only after A–D acceptance evidence, not after this plan is written.
