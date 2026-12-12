import type { ConnectorBindingDto, ConnectorBindingListQuery, ConnectorSpec, CreateConnectorBindingBody, OperationSpec, UpdateConnectorBindingBody } from "@starterkit/shared/contracts/integrations";
import { sameBindingSelection, type Environment } from "@starterkit/shared/integrations";
import { mappingTargets } from "@starterkit/shared/mapping";
import { isSuperadmin } from "@starterkit/shared/permissions";
import { and, eq, ilike, isNull, sql } from "drizzle-orm";
import { db, type InTx } from "../../kernel/db";
import { ApiError, errorDetail, isUniqueViolation, notFound } from "../../kernel/errors";
import { isUuid } from "../../kernel/parse";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { recordActivity } from "../audit";
import { currentMutationActor, rolesOf, type Ctx } from "../auth";
import { spaceAccessOf, spaces, withSpace } from "../spaces";
import { connectorSpaceBindings as bindings, connectors, connectorVersions } from "./schema";
import { users } from "../users";
import type { CallOrigin } from "./call-log";
import { mappingCallVisibility, type MappingOrigin } from "./call-scope";
import { captureTransport, sendCaptured, connectorOf, versionsOf } from "./service";

/** Stable key ordering and only the sanitized wire structure. A publication always has an independent UUID pin. */
export const operationSchemaHash = (op: OperationSpec, projection = mappingTargets(op)) =>
  specHash({ key: op.key, method: op.method, ...projection });
type Binding = typeof bindings.$inferSelect;
const unavailable = () => new ApiError("invalid_state", "The published connector operation changed or is unavailable. Review the binding and mapping.");
const scope = (ctx: Ctx) => ({ spaceIds: [ctx.space!.id], userId: ctx.user.id });

function bindingDto(binding: Binding, name: string, version: { id: string; spec: unknown } | null): ConnectorBindingDto {
  const spec = version?.spec as ConnectorSpec | undefined;
  return {
    id: binding.id, connectorId: binding.connectorId, name, enabled: binding.enabled, operationKeys: binding.operationKeys,
    environments: binding.environments, operations: (spec?.operations ?? []).filter(op => binding.operationKeys.includes(op.key)).map(op => {
      const projected = mappingTargets(op);
      return { key: op.key, name: op.name, connectorVersionId: version!.id, schemaHash: operationSchemaHash(op, projected),
        fields: projected.ok ? projected.operationFields : null, problems: projected.ok ? [] : projected.problems };
    }),
  };
}

export function bindingPage(ctx: Ctx, q: ConnectorBindingListQuery, admin: boolean) {
  return withSpace(scope(ctx), async tx => {
    const where = and(eq(bindings.spaceId, ctx.space!.id), admin ? undefined : and(eq(bindings.enabled, true), isNull(connectors.disabledAt)),
      q.q ? ilike(connectors.name, "%" + likeEscape(q.q) + "%") : undefined);
    const from = tx.select({ binding: bindings, name: connectors.name, version: { id: connectorVersions.id, spec: connectorVersions.spec } }).from(bindings)
      .innerJoin(connectors, eq(connectors.id, bindings.connectorId)).leftJoin(connectorVersions,
        and(eq(connectorVersions.connectorId, connectors.id), eq(connectorVersions.status, "published")));
    return pageQuery({ rows: from.where(where).$dynamic(), count: tx.select(one).from(bindings).innerJoin(connectors, eq(connectors.id, bindings.connectorId)).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { name: connectors.name }, "name", bindings.id), query: q, on: tx, map: row => bindingDto(row.binding, row.name, row.version) });
  });
}

async function bindingRow(tx: InTx, spaceId: string, id: string) {
  const [binding] = await tx.select().from(bindings).where(and(eq(bindings.spaceId, spaceId), eq(bindings.id, id))).for("update");
  if (!binding) throw notFound("connector binding");
  return binding;
}
async function activeSpace(tx: InTx, id: string) {
  const [space] = await tx.select({ status: spaces.status }).from(spaces).where(eq(spaces.id, id)).for("share");
  if (!space) throw notFound("space");
  if (space.status === "archived") throw new ApiError("space_archived");
}
async function bindingAdmin(tx: InTx, ctx: Ctx) {
  const actor = await currentMutationActor(tx, ctx, "integration.manage", "request");
  if (!isSuperadmin(actor.user.roles) && !(await spaceAccessOf(tx, actor.user.id, ctx.space!.id)).can.has("member.manage")) throw new ApiError("forbidden");
  await activeSpace(tx, ctx.space!.id);
  return actor;
}
function checkOperations(version: { spec: unknown } | null, keys: string[]) {
  const spec = version?.spec as ConnectorSpec | undefined;
  if (!spec || keys.some(key => !spec.operations.some(op => op.key === key))) throw unavailable();
}
const auditBinding = (row: Binding) => ({ spaceId: row.spaceId, connectorId: row.connectorId, operationKeys: row.operationKeys, environments: row.environments, enabled: row.enabled });

export function createBinding(ctx: Ctx, input: CreateConnectorBindingBody) {
  return withSpace(scope(ctx), async tx => {
    const connector = await connectorOf(tx, input.connectorId, true);
    const actor = await bindingAdmin(tx, ctx);
    const { published } = await versionsOf(tx, connector.id);
    checkOperations(published, input.operationKeys);
    const [row] = await tx.insert(bindings).values({ ...input, spaceId: ctx.space!.id, id: Bun.randomUUIDv7(), createdBy: actor.user.id }).returning()
      .catch((e: unknown) => { throw isUniqueViolation(e) ? new ApiError("duplicate", "This connector already has a binding in the space.") : e; });
    await recordActivity(tx, actor, { action: "integration.binding_create", target: { type: "connector_binding", id: row!.id, label: connector.name }, after: auditBinding(row!) });
    return bindingDto(row!, connector.name, published);
  });
}

export function changeBinding(ctx: Ctx, id: string, input?: UpdateConnectorBindingBody) {
  return withSpace(scope(ctx), async tx => {
    const binding = await bindingRow(tx, ctx.space!.id, id);
    const connector = await connectorOf(tx, binding.connectorId, true);
    const actor = await bindingAdmin(tx, ctx);
    const target = { type: "connector_binding", id, label: connector.name };
    const where = and(eq(bindings.spaceId, binding.spaceId), eq(bindings.id, id));
    if (!input) {
      await tx.delete(bindings).where(where);
      await recordActivity(tx, actor, { action: "integration.binding_delete", target, before: auditBinding(binding) });
      return { ok: true };
    }
    const { expected, ...changes } = input;
    if (expected && (binding.enabled !== expected.enabled ||
        !sameBindingSelection(binding.environments, expected.environments) ||
        !sameBindingSelection(binding.operationKeys, expected.operationKeys))) {
      throw new ApiError("invalid_state", "This binding changed. Reload its current settings before saving.");
    }
    const { published } = await versionsOf(tx, connector.id);
    if (input.operationKeys || input.enabled === true) checkOperations(published, input.operationKeys ?? binding.operationKeys);
    const [row] = await tx.update(bindings).set(changes).where(where).returning();
    await recordActivity(tx, actor, { action: "integration.binding_update", target, before: auditBinding(binding), after: auditBinding(row!) });
    return bindingDto(row!, connector.name, published);
  }).catch((error: unknown) => {
    const state = errorDetail(error).code;
    if (!input && (state === "23001" || state === "23503")) throw new ApiError("invalid_state", "A mapping version uses this binding. Disable it to stop calls.");
    throw error;
  });
}

/** Caller owns this space transaction and has checked its business permission. Capture takes the publication lock. */
async function publishedOperation(tx: InTx, spaceId: string, bindingId: string, key: string, environment?: Environment) {
  const binding = await bindingRow(tx, spaceId, bindingId);
  const connector = await connectorOf(tx, binding.connectorId, true);
  if (!binding.enabled || connector.disabledAt || !binding.operationKeys.includes(key) || (environment && !binding.environments.includes(environment))) throw new ApiError("forbidden");
  const { published } = await versionsOf(tx, connector.id);
  const spec = published?.spec as ConnectorSpec | undefined;
  const op = spec?.operations.find(op => op.key === key);
  if (!published || !spec || !op) throw unavailable();
  return { binding, connector, published, spec, op };
}

/** The mapping module uses the same projection for preview/publication as the final capture. */
export async function boundOperationMetadata(tx: InTx, userId: string, spaceId: string, bindingId: string, key: string, environment?: Environment) {
  await requireMappingView(tx, spaceId, userId);
  const { binding, connector, published, op } = await publishedOperation(tx, spaceId, bindingId, key, environment);
  return { ...bindingDto(binding, connector.name, published).operations.find(o => o.key === op.key)!, environments: binding.environments, connectorName: connector.name };
}

async function requireMappingView(tx: InTx, spaceId: string, userId: string) {
  const [actor] = await tx.select({ roles: rolesOf(users.id) }).from(users)
    .where(and(eq(users.id, userId), eq(users.isActive, true), eq(users.mustChangePassword, false))).for("share");
  if (!actor || (!isSuperadmin(actor.roles) && !(await spaceAccessOf(tx, userId, spaceId)).can.has("mapping.view"))) throw new ApiError("forbidden");
}

export type BoundCommand = MappingOrigin & ({ ctx: Ctx; workerUserId?: never } | { workerUserId: string; ctx?: never }) & {
  bindingId: string; expectedConnectorVersionId: string; expectedSchemaHash: string; environment: Environment; operationKey: string;
  origin: CallOrigin; operationCallId: string;
  /** Serialize owner-row changes before taking the connector binding and publication locks. */
  lockOwner?: (tx: InTx) => Promise<void>;
  /** The execution owner durably claims this attempt and checks its specific business guard in this transaction. */
  beforeDispatch: (tx: InTx, operationCallId: string) => Promise<void>;
} & ({ body: unknown; maskedTargetPaths: readonly string[]; preparePayload?: never } |
  { preparePayload: (tx: InTx) => Promise<{body: unknown; maskedTargetPaths: readonly string[]}>; body?: never; maskedTargetPaths?: never });

/** Captures exactly the authorized published operation before either network call; no retries or live lookup after commit. */
export async function callBoundOperation(input: BoundCommand, on: typeof db = db) {
  if ("rollback" in on) throw new Error("Connector dispatch requires a top-level database pool.");
  const { bindingId, environment: env, spaceId, mappingId, mappingVersionId, executionId, operationCallId } = input;
  if (![spaceId, bindingId, mappingId, mappingVersionId, executionId, operationCallId, input.expectedConnectorVersionId].every(isUuid))
    throw new ApiError("bad_request", "Use a valid identifier for the mapping, publication and execution.");
  const actorId = input.ctx?.user.id ?? input.workerUserId!;
  const scope = { spaceId, mappingId, mappingVersionId, executionId };
  const captured = await withSpace({ spaceIds: [spaceId], userId: actorId }, async tx => {
    await input.lockOwner?.(tx);
    const { connector, published, spec, op } = await publishedOperation(tx, spaceId, bindingId, input.operationKey, env);
    if (input.ctx) await currentMutationActor(tx, input.ctx, null, "request");
    await activeSpace(tx, spaceId);
    await requireMappingView(tx, spaceId, actorId);
    const [allowed] = await tx.select({ id: spaces.id }).from(spaces).where(and(eq(spaces.id, spaceId), mappingCallVisibility(tx, actorId, {
      spaceId: sql`${spaceId}::uuid`, mappingId: sql`${mappingId}::uuid`, mappingVersionId: sql`${mappingVersionId}::uuid`,
    })));
    if (!allowed) throw new ApiError("forbidden");
    const projection = mappingTargets(op);
    if (!projection.ok || published.id !== input.expectedConnectorVersionId || operationSchemaHash(op, projection) !== input.expectedSchemaHash) throw unavailable();
    const payload = input.preparePayload ? await input.preparePayload(tx) : input;
    const maskedTargetPaths = [...new Set([...payload.maskedTargetPaths, ...projection.operationFields.targets.filter(t => t.masked || t.mode === "fixed").map(t => t.path)])];
    const transport = await captureTransport(tx, connector.id, env);
    await input.beforeDispatch(tx, operationCallId);
    return { body: payload.body, connectorId: connector.id, op, env, settings: spec.environments[env], ...transport, maskedTargetPaths,
      call: { origin: input.origin, actorId, scope, operationCallId, connectorVersion: published.version, connectorName: connector.name } };
  }, on);
  const result = await sendCaptured(captured);
  const { outcome, status, success, message, externalId, ms } = result;
  return { outcome, status, success, message, externalId, ms, operationCallId };
}
