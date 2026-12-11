# Dynamic Space Access Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver configurable space roles, correct scoped delegation, dynamic workflow approvers and a usable Members/Roles UI without losing existing access or history.

**Architecture:** Keep role definitions in RBAC and memberships in spaces. Resolve app action permissions, delegation authority and space action permissions separately; one shared access-mutation lock protects invariants across modules. Existing RLS and BFF boundaries remain authoritative.

**Tech Stack:** Bun 1.4.3, Node 24, PostgreSQL 18, Next 16.4.5, React 19.3.0, Elysia 1.4.30, Drizzle 0.45.4, Zod 4.6.7, TypeScript 6.0.3. No new dependency.

**Spec:** [Approved design](../specs/2026-12-11-shared-builders-design.md), Delivery A. Execute before B/C/D. Common release and workspace requirements: [delivery index](2026-12-11-shared-builders.md).

## Global Constraints

- Preserve existing records, memberships, workflow snapshots, role edits and notification history. No database reset or migration that re-seeds over user edits.
- Pure contracts/helpers live in `packages/shared`; visual primitives live in `packages/ui`; web features do not import sibling features; API modules expose integrations through their `index.ts`.
- The API owns authorization and persistence. Browser requests use same-origin BFF routes, CSRF, existing body limits and the documented route-check order. No new bespoke Next API route.
- English product copy; token-based colors, spacing and motion; existing badges, notices, toasts, filters, tables and shell.
- Existing space tokens `space_admin`, `maker`, `checker`, `viewer` remain stable keys. Global assignments do not grant space data access.
- Full `bun run check` before each commit. Related tests during development; generated API docs must match contracts/routes.

## Review Focus

1. A zero-permission role named by a workflow still confers authority: delegation checks role identity as well as capabilities (A3).
2. An already-customized global role named “Space maker” must not be overwritten or mistaken for the legacy space role (A1).
3. Two role edits or a role edit racing user deactivation must not remove every manager (A3).
4. A UUID-based `space:` selector must not be misread as a global role or fail the old 40-character limit (A4).
5. An approver added after request creation needs one notification, while removal immediately hides protected content (A4).

## Task 1: A1 — Stable role keys and compatible schema upgrade

**Files:** Modify `apps/api/src/modules/rbac/schema.ts`, `apps/api/src/modules/spaces/schema.ts`, `apps/api/src/db/seed/{roles,local,approvals}.ts`, `packages/shared/src/{permissions,spaces}.ts`, `packages/shared/src/contracts/{spaces,rbac}.ts`. Create `apps/api/drizzle/0019_dynamic_space_roles.sql` with generated `meta/` entries, `apps/api/test/db/space-role-upgrade.test.ts`, `packages/shared/src/space-access.test.ts`. If another migration landed, reserve the next sequence before generating; never modify an applied migration.

**Interfaces:** Produce `RoleKey = string` validated by `/^[a-z0-9_-]{2,40}$/`, `SpacePermission = string` classified through module scope and `isSpacePermission(name: string): boolean`. Keep legacy guard constants through this migration task; A2 switches guards to capabilities. Extend `RoleDto` with `key`, `memberCount`, `spaceCount`; `SpaceRowDto`/member DTOs with aligned `roleNames` and effective `can` on space rows. Update all DTO producers and fixtures together; during A1 derive `can` through a compatibility adapter preserving existing access. `SetSpaceMemberBody.roles` accepts 1–20 distinct RoleKeys. New role keys equal their UUID. A1 preserves the existing assignment allowlist until A3 implements safe custom-role assignment.

- [ ] Write failing migration/contract tests, including these assertions using the isolated-schema migration helper:
  ```ts
  expect(after.memberships).toEqual(before.memberships);
  expect(after.workflowSnapshots).toEqual(before.workflowSnapshots);
  expect(after.customizedRole).toEqual(before.customizedRole);
  expect(after.rolesByKey.space_admin.permissions).toEqual(['member.manage']);
  expect(RoleKey.safeParse('space:maker').success).toBe(false);
  expect(SetSpaceMemberBody.safeParse({ roles: Array(21).fill('maker') }).success).toBe(false);
  ```
  Also assert second migration/seed makes no changes, edited built-ins stay edited, empty legacy spaces remain empty, and dangling memberships fail migration instead of disappearing.
- [ ] Run `cd apps/api && bun test test/db/space-role-upgrade.test.ts`; expect the new migration assertions to fail. Run `cd packages/shared && bunx vitest run src/space-access.test.ts`; expect missing contracts.
- [ ] Generate the migration after adding nullable key, backfill existing global keys from IDs, insert dedicated legacy roles, then enforce not-null/unique/FK and remove the fixed-role constraint. Built-in labels: Space admin, Space maker, Space checker, Space viewer; on name collision choose the first available suffix ` (2)`, ` (3)` within the existing role-name limit. Add `member.manage` once to dedicated space_admin and existing global roles carrying `space.manage`. No other global grant changes. Seed keys explicitly, never infer a built-in by display name after creation. Include role inserts/grants in the migration rather than relying on a seed after constraints.
- [ ] Run both commands again; expect pass. Update affected DTO fixtures and generated schemas; run the API migration and seed suites plus shared tests.
- [ ] Run `bun run check`; commit only A1 files as `feat(spaces): migrate memberships to stable configurable roles`.

## Task 2: A2 — Scoped access and delegation contracts

**Files:** Create `apps/api/src/modules/spaces/access.ts`. Modify `modules/spaces/{service,rules,index,controller}.ts`, `modules/auth/{sessions,guard,controller,index}.ts`, `packages/shared/src/contracts/auth.ts`, `apps/web/src/lib/server/{session,page-guard}.ts`, `apps/web/src/lib/client/auth-context.tsx`, `apps/web/src/app/(main)/layout.tsx`, and existing auth/space architecture tests.

**Interfaces:** Export through spaces: `spaceAccessOf(tx: Tx,userId: string,spaceId: string): Promise<{roles: string[]; can: Set<string>}>`, `fullSpaceAccess(tx: Tx)` with the same result. Replace legacy constants with `SPACE_ACTION.manageMembers = 'member.manage'`, `ANY_MEMBER = 'any_member'`. Define `SpaceGuard = {space: SpacePermission | typeof ANY_MEMBER} & ({or?: PermissionName; requireApp?: never} | {requireApp: PermissionName; or?: never})`. `requireApp` requires BOTH the scoped capability and app permission before the handler; it never grants a membership bypass. Existing `or` stays metadata-only and mutually exclusive with `requireApp`. `Ctx.space` adds `can`; `AuthUser.perms` contains app-action permissions only. Keep `actorPermissions(tx,userId)` as the raw grants from global assignments for rank/delegation checks, and add `grantablePermissions: string[]` to `AuthContextDto`/web context. UI `can()` still checks app-action permissions, never delegation rights.

- [ ] Add failing assertions in `modules/auth/tests/integration/{guard,sessions}.test.ts` and `modules/spaces/tests/integration/spaces.test.ts`:
  ```ts
  expect(globalRoleOnly.spaceData.status).toBe(403);
  expect(spaceRoleOnly.globalAdminAction.status).toBe(403);
  expect(memberOfA.readB.status).toBe(403);
  expect(revoked.nextRequest.status).toBe(403);
  expect(context.permissions).not.toContain('member.manage');
  expect(context.grantablePermissions).toContain('member.manage');
  ```
  Include unknown space/non-UUID, archived writes, metadata-only `or` access, Superadmin and custom actions registered under scoped modules. For `requireApp`, assert 403 before handler for either missing half and success only with both; architecture fixtures reject simultaneous `or`/`requireApp` and accept authorized scoped writes through `withSpace`.
- [ ] Run `cd apps/api && bun test src/modules/auth/tests/integration/guard.test.ts src/modules/spaces/tests/integration/spaces.test.ts`; confirm failures are the new expectations.
- [ ] Implement scoped joins and classification. Preserve raw-grant APIs for role/user escalation; filter only action-context outputs. Update every fixed-array space guard and web page guard to capabilities or ANY_MEMBER, plus architecture checkers and their violation fixtures. Update context decoding, prefetch and web test providers together.
- [ ] Run the targeted suites plus auth-context/page-guard and architecture tests; expect no cross-scope access. Regenerate schemas/endpoint table.
- [ ] Run `bun run check`; commit as `feat(auth): separate space actions from global delegation authority`.

## Task 3: A3 — Safe membership and role mutations

**Files:** Create `apps/api/src/modules/spaces/delegation.ts`, `apps/api/src/modules/spaces/tests/integration/delegation.test.ts`; modify `modules/spaces/service.ts`, `modules/rbac/{service,controller,index}.ts`, `modules/users/service.ts`, `kernel/locks.ts` only if a named lock is needed, `packages/shared/src/contracts/rbac.ts`, `docs/api/README.md`.

**Interfaces:** `assertMemberDelegation(tx: InTx,ctx: Ctx,spaceId: string,before: string[],after: string[]): Promise<void>`; `assertManagersRemain(tx: InTx,change: {roleId?:string; nextPermissions?:string[]; inactiveUserIds?:string[]}): Promise<void>`; `roleImpact(ctx: Ctx,id: string,body: UpdateRoleBody): Promise<{memberCount:number;spaceCount:number;blocked:boolean}>`. Add `POST /v1/roles/:id/impact` guarded by `role.edit` (read-only calculation, document no-audit exception); final PATCH always recalculates under locks.

- [ ] Write failing cases in new delegation tests and existing members/rbac/users tests:
  ```ts
  expect(localManager.addUnheldZeroPermissionRole.status).toBe(403);
  expect(localManager.selfPromotion.status).toBe(403);
  expect(globalAdmin.grantUnheldCapability.status).toBe(403);
  expect(removeLastManager.code).toBe('last_space_admin');
  expect(racingResults.filter(r => r.status === 200)).toHaveLength(1);
  expect(renamedRole.key).toBe(originalRole.key);
  ```
  Cover gained AND removed role capabilities; a manager role edited in another tab; permission-edit vs user/bulk deactivation; role deletion referenced by membership or active workflow; no-op writes produce no audit; empty-space provisioning and repair.
- [ ] Run `cd apps/api && bun test src/modules/spaces/tests/integration/delegation.test.ts`; confirm new cases fail.
- [ ] Use the existing `spaceAdmins` advisory lock before any affected user/role row locks, with a consistent order across membership, role edits/grants, workflow role reference writes and deactivation. Read actor grants and target-role permissions only after these locks. Creating a space grants the creator the current dedicated space_admin role only if it still contains `member.manage` and every capability being granted is delegable; otherwise return an actionable 409. Preserve user-edited presets. A first member of a legacy empty space must be active and hold member.manage. Do not silently bypass last-manager checks for global admins. Archive/recovery stays metadata management under existing guards.
- [ ] Run delegation/members/rbac/users suites including lock-wait tests; assert exactly one winning mutation and correct audit. Add audit snapshot role names alongside immutable keys. Validate the impact endpoint with no CSRF bypass and no state changes.
- [ ] Run `bun run check`; commit as `feat(spaces): enforce delegation and last-manager invariants`.

## Task 4: A4 — Dynamic workflow selectors and current approver notifications

**Files:** Modify `packages/shared/src/{workflows.ts,contracts/workflows.ts}`, `apps/api/src/modules/approvals/{schema,workflows,requests,notifications,controller,index}.ts`, definition/visibility types in `apps/api/src/modules/notifications/registry.ts`, `apps/api/src/modules/{spaces,rbac,users}/service.ts`, `apps/api/src/kernel/jobs.ts`, `apps/api/src/worker.ts`, `apps/api/src/modules/index.ts`. Create `modules/approvals/recipient-jobs.ts`, `modules/approvals/tests/integration/dynamic-roles.test.ts`, `modules/approvals/tests/integration/recipient-jobs.test.ts`, migration `0020_approval_recipient_notifications.sql` with meta and the documented mixed-scope RLS allowance.

**Interfaces:** `spaceRoleOf(entry: string): string|null` accepts valid RoleKey after `space:`; max selector length 46 while unprefixed global-role limits remain 40. Add paged `GET /v1/workflows/space-roles` under `workflow.view`, and `GET /v1/spaces/:spaceId/roles` under ANY_MEMBER or global space.view. Role option DTO `{key,name,can,assignable,blockedReason}`. `enqueueApprovalRecipients(tx: InTx,input:{spaceId?:string;userIds?:string[];roleKeys?:string[];requestId?:string}): Promise<void>` schedules scoped reconciliation after membership/grant/status/request-level changes.

- [ ] Add failing tests for UUID selectors, custom role rename, archived/deleted role references, same role across two spaces and global requests rejecting space-only eligibility. Notifications assert:
  ```ts
  expect(await visibleItems(newApprover, request.id)).toHaveLength(1);
  expect(await visibleItems(newApprover, request.id)).toHaveLength(1); // replay job
  expect(await visibleItems(removedApprover, request.id)).toHaveLength(0);
  expect(selfApproval.status).toBe(409);
  ```
  Also pin current active membership, all/count groups, concurrent level advancement and rollback producing no notification. Advancing to another level hides the old event even when the same user is eligible at the new level; exactly one current-level item remains.
- [ ] Run the two new API test files; expect failures before dynamic selectors/job registration exist.
- [ ] Implement role lookup by immutable key, preserving legacy and global selectors and all stored chain JSON. Validate references on draft save/submit/publication; pin referenced roles while publishing to serialize against deletion. Protect pending request selectors from deletion too. Notification definition `approval.action_required` uses a stable event key per request/level/recipient. Add approval-owned `approval_recipient_notifications(requestId,spaceId,level,recipientId,eventId)` with unique request/level/recipient and event ID, restricted foreign keys and `space_or_global` RLS. Extend notification `visible(who,subjectId,spaceId,eventId)` with the fourth SQL-expression argument; old definitions may ignore it. Insert the event bridge in the same transaction as notify, then require its exact level to equal the request's current waiting level and the recipient to remain eligible. Existing workflow-publication notifications remain distinct. Reconciliation scans waiting requests in cursor batches of 100, resumes via job cursor, and never rewrites frozen recipient arrays. New users get their own deduplicated event; removed users are hidden by the same live eligibility rule used by approvals. No polling loop replaces SSE.
- [ ] Run new tests plus `space-requests`, requests, workflows, notifications inbox/stream and job tests; verify one notification under duplicate/concurrent reconciliation and count/list/action parity after revoke.
- [ ] Regenerate API docs, run `bun run check`; commit as `feat(approvals): resolve dynamic space roles and refresh recipients`.

## Task 5: A5 — Members and Roles UI with migration acceptance

**Files:** Modify `apps/web/src/features/spaces/{members-page,member-dialogs,member-columns,space-switcher,create-space-dialog,use-spaces}.tsx/.ts` as applicable; remove `role-matrix.tsx` and its obsolete test after replacing its usage. Modify `features/rbac/{role-detail,roles-page,use-rbac}.tsx/.ts`, `features/approvals/levels-editor.tsx`, `components/role-checklist.tsx`, `lib/shared/{queries,matrix,categories}.ts`. Create `lib/client/use-space-role-options.ts`, `features/rbac/permission-groups.tsx`, `apps/web/tests/e2e/space-access.spec.ts`.

**Interfaces:** `useSpaceRoleOptions(spaceId:string)` supplies paged searchable options from A4; workflow role options use their own approvals query key. RoleChecklist accepts named options and disabled reasons, not built-in constants. Reuse existing matrix selection helpers per scope group. Keep role key distinct from label in UI state.

- [ ] Add web/E2E assertions: custom role appears in Members and workflow selectors, rename preserves selection, existing grants survive upgrade, scope labels display, impact counts display before save, blocked assignment explains why, first-manager creation copy is visible, no fixed matrix remains. Keyboard focus returns to row action after edit/remove; empty/search/error/stale/loading states remain.
- [ ] Run `bun run --filter @starterkit/web test -- space`; new assertions should fail. Add E2E cases before rendering changes and record their expected missing controls.
- [ ] Implement with current Panel/Notice/Badge/FilterLayout/Combobox primitives. Before web changes read the relevant installed Next docs per apps/web/AGENTS.md. Invalidate role catalog, space membership, workflow options and auth-context consumers after saves. Revoked access handles 403 without stale data leakage.
- [ ] Run focused web tests, `bun run api:schemas`, `bun run check`, production E2E build and desktop/tablet/mobile access cases via the common gate. Verify a populated database upgrade in an isolated schema; do not reset the user's database. Record query coverage and local OrbStack smoke results.
- [ ] Commit as `feat(web): manage space roles through the shared role catalog`; mark Delivery A complete only after all A1–A5 evidence exists.
