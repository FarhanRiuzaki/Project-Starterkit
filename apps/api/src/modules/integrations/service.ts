// Open API connectors (DEC-053, from the product fork): an integration.manage holder edits a connector's draft (only its maker
// saves it), another one publishes it (a Superadmin their own only by override, with a reason). Secrets are replaced
// per environment, encrypted; answers and activity say which are set, never their values. Another module calls a
// connector's live operation through callOperation (the connector on, its circuit closed, the call logged with the
// caller's origin).
import type { Page } from "@starterkit/shared/contracts/common";
import type {
  ConnectorDetailDto, ConnectorListQuery, SecretChangeDto, TokenCheckBody, TokenCheckDto, TryBody, TryDto, ConnectorRowDto, ConnectorSpec, ConnectorVersionDto, CreateConnectorBody, DisableConnectorBody, ReplaceSecretsBody,
  SaveConnectorBody, OperationSpec, EnvironmentSettings,
} from "@starterkit/shared/contracts/integrations";
import { ConnectorSpec as SpecSchema } from "@starterkit/shared/contracts/integrations";
import type { ReviewVersionBody } from "@starterkit/shared/contracts/workflows";
import { ENVIRONMENTS, type Environment, maskTree, readPath } from "@starterkit/shared/integrations";
import { and, eq, ilike, inArray, isNotNull, isNull, max, sql } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../../kernel/crypto";
import { db, type InTx } from "../../kernel/db";
import { ApiError, isUniqueViolation, notFound, tooManyAttempts } from "../../kernel/errors";
import { likeEscape, pageQuery, sortSql } from "../../kernel/pagination";
import { specHash } from "../../kernel/versions";
import { assertMaker, reviewCode, reviewRule, userNames, type VersionRow, versionDto, versionPeople } from "../approvals";
import { recordActivity } from "../audit";
import { type Ctx, RateLimiter, retryText } from "../auth";
import { CallDraft, type CallMeta, type CallOrigin } from "./call-log";
import { publicKeyPem } from "./profile";
import { connectorCircuits, connectors, connectorSecretChanges, connectorSecrets, connectorTokens, connectorVersions, secretChangeAad, secretsAad } from "./schema";
import { accessToken, NotSent, type SendResult, sendOperation } from "./transport";

const EDITORS = "an integration manager"; // a holder of integration.manage (Permissions: module Integration, action Manage), as approvals says "a workflow manager"
const canEdit = (ctx: Ctx) => ctx.perms.has("integration.manage");
const target = (id: string, name: string) => ({ type: "connector", id, label: name });
const DUPLICATE = "A connector with this name exists. Pick another name.";
const named = async <T>(p: Promise<T>): Promise<T> => p.catch((e) => { throw isUniqueViolation(e) ? new ApiError("duplicate", DUPLICATE) : e; });

export type Secrets = { clientId?: string; clientSecret?: string; publicKey?: string; caBundle?: string };
const SECRET_KEYS = ["clientId", "clientSecret", "publicKey", "caBundle"] as const;

export async function connectorOf(tx: InTx, id: string, lock = false) {
  const q = tx.select().from(connectors).where(eq(connectors.id, id));
  const [c] = lock ? await q.for("update") : await q;
  if (!c) throw notFound("connector");
  return c;
}
export async function versionsOf(tx: InTx, id: string) {
  const rows = await tx.select().from(connectorVersions).where(and(eq(connectorVersions.connectorId, id), inArray(connectorVersions.status, ["draft", "in_review", "published"])));
  return { published: rows.find((r) => r.status === "published") ?? null, open: rows.find((r) => r.status === "draft" || r.status === "in_review") ?? null };
}
/** An environment's stored secrets, decrypted (for the transport; never answered). */
export async function secretsOf(tx: InTx, connectorId: string, env: Environment): Promise<Secrets | null> {
  const [s] = await tx.select({ enc: connectorSecrets.secretEnc }).from(connectorSecrets).where(and(eq(connectorSecrets.connectorId, connectorId), eq(connectorSecrets.environment, env)));
  return s ? (JSON.parse(decryptSecret(s.enc, secretsAad(connectorId, env))) as Secrets) : null;
}

/** GET /integrations/connectors. */
export function connectorPage(q: ConnectorListQuery): Promise<Page<ConnectorRowDto>> {
  return db.transaction(async (tx) => {
    const where = q.q ? ilike(connectors.name, `%${likeEscape(q.q)}%`) : undefined;
    const page = await pageQuery({
      rows: tx.select().from(connectors).where(where).$dynamic(), count: tx.select({ id: connectors.id }).from(connectors).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { name: sql`lower(${connectors.name})`, createdAt: connectors.createdAt }, "name", connectors.id), query: q, map: (c) => c, on: tx,
    });
    const ids = page.items.map((c) => c.id);
    const vs = ids.length ? await tx.select().from(connectorVersions).where(and(inArray(connectorVersions.connectorId, ids), inArray(connectorVersions.status, ["draft", "in_review", "published"]))) : [];
    const circuits = ids.length ? await tx.select().from(connectorCircuits).where(inArray(connectorCircuits.connectorId, ids)) : [];
    const now = new Date();
    const linkOf = (id: string, env: Environment | null): ConnectorRowDto["link"] => {
      const k = env ? circuits.find((x) => x.connectorId === id && x.environment === env) : undefined;
      if (!k) return { state: "none", failures: 0 };
      // any answer clears openUntil; a pause that ended without one since still reads failing
      const state = k.openUntil && k.openUntil > now ? "paused" : k.failures > 0 || k.openUntil ? "failing" : "answered";
      return { state, failures: k.failures };
    };
    const items = page.items.map((c): ConnectorRowDto => {
      const pub = vs.find((v) => v.connectorId === c.id && v.status === "published");
      const open = vs.find((v) => v.connectorId === c.id && v.status !== "published");
      const spec = (pub ?? open)?.spec as ConnectorSpec | undefined;
      return {
        id: c.id, name: c.name, profile: spec?.profile ?? "sealed_hmac_v1", active: pub ? (pub.spec as ConnectorSpec).active : null, operations: spec?.operations.length ?? 0,
        published: pub ? { version: pub.version, decidedAt: pub.decidedAt?.toISOString() ?? null } : null,
        open: open ? { version: open.version, status: open.status as "draft" | "in_review", updatedAt: open.updatedAt.toISOString() } : null,
        disabled: !!c.disabledAt, updatedAt: ((open ?? pub)?.updatedAt ?? c.createdAt).toISOString(),
        link: linkOf(c.id, pub ? (pub.spec as ConnectorSpec).active : null),
      };
    });
    return { ...page, items };
  });
}

async function detail(tx: InTx, ctx: Ctx, id: string): Promise<ConnectorDetailDto> {
  const c = await connectorOf(tx, id);
  const { published, open } = await versionsOf(tx, id);
  const n = await userNames(tx, [...versionPeople(published as VersionRow | null), ...versionPeople(open as VersionRow | null), c.disabledBy]);
  const flags = Object.fromEntries(await Promise.all(ENVIRONMENTS.map(async (e) => {
    const s = await secretsOf(tx, id, e);
    return [e, Object.fromEntries(SECRET_KEYS.map((k) => [k, !!s?.[k]]))];
  }))) as ConnectorDetailDto["secrets"];
  const { blocked, overrideOnly } = reviewRule(ctx, open as VersionRow | null, canEdit(ctx), EDITORS);
  const ch = await secretChangeOf(tx, id, "prod");
  const chRule = ch ? reviewRule(ctx, asVersion(ch), canEdit(ctx), EDITORS, "change") : null;
  const chMaker = ch?.makerId ? { id: ch.makerId, name: (await userNames(tx, [ch.makerId])).get(ch.makerId) ?? null } : null;
  return {
    id: c.id, name: c.name,
    secretChange: ch && chRule ? { environment: "prod", replaced: ch.replaced as SecretChangeDto["replaced"], maker: chMaker, at: ch.updatedAt.toISOString(), reviewBlocked: chRule.blocked, overrideOnly: chRule.overrideOnly } : null,
    published: published ? versionDto<ConnectorSpec>(published as VersionRow, n) as ConnectorVersionDto : null,
    open: open ? versionDto<ConnectorSpec>(open as VersionRow, n) as ConnectorVersionDto : null,
    secrets: flags,
    disabled: c.disabledAt ? { at: c.disabledAt.toISOString(), reason: c.disabledReason ?? "", by: c.disabledBy ? { id: c.disabledBy, name: n.get(c.disabledBy) ?? null } : null } : null,
    canEdit: canEdit(ctx), reviewBlocked: blocked, overrideOnly,
  };
}
/** GET /integrations/connectors/{id}. */
export const connectorDetail = (ctx: Ctx, id: string) => db.transaction((tx) => detail(tx, ctx, id));

/** POST /integrations/connectors: a connector and its first draft. */
export async function createConnector(ctx: Ctx, b: CreateConnectorBody): Promise<ConnectorDetailDto> {
  const id = Bun.randomUUIDv7();
  await named(db.transaction(async (tx) => {
    await tx.insert(connectors).values({ id, name: b.spec.name });
    await tx.insert(connectorVersions).values({ id: Bun.randomUUIDv7(), connectorId: id, version: 1, status: "draft", spec: b.spec, makerId: ctx.user.id });
    await recordActivity(tx, ctx, { action: "integration.create", target: target(id, b.spec.name), after: { name: b.spec.name, operations: b.spec.operations.length } });
  }));
  return connectorDetail(ctx, id);
}

/** POST …/{id}/draft: a new draft from the live version, unless one is open. */
export async function startDraft(ctx: Ctx, id: string): Promise<ConnectorDetailDto> {
  await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const { published, open } = await versionsOf(tx, id);
    if (open) throw new ApiError("invalid_state", open.status === "draft" ? "A draft of this connector is open already." : "A version of this connector waits for approval.");
    const [m] = await tx.select({ v: max(connectorVersions.version) }).from(connectorVersions).where(eq(connectorVersions.connectorId, id));
    const version = (m?.v ?? 0) + 1;
    await tx.insert(connectorVersions).values({ id: Bun.randomUUIDv7(), connectorId: id, version, status: "draft", spec: published!.spec, makerId: ctx.user.id });
    await recordActivity(tx, ctx, { action: "integration.save", target: target(id, c.name), after: { version, from: published?.version ?? null } });
  });
  return connectorDetail(ctx, id);
}

async function draftOf(tx: InTx, id: string) {
  const [d] = await tx.select().from(connectorVersions).where(and(eq(connectorVersions.connectorId, id), inArray(connectorVersions.status, ["draft", "in_review"]))).for("update");
  if (!d) throw new ApiError("invalid_state", "This connector has no open draft. Start one first.");
  return d;
}
const hasPublished = async (tx: InTx, id: string) => (await tx.select({ id: connectorVersions.id }).from(connectorVersions).where(and(eq(connectorVersions.connectorId, id), eq(connectorVersions.status, "published")))).length > 0;

/** PATCH …/{id}/draft (autosave); nothing when unchanged. A never-published connector takes the draft's name. */
export async function saveDraft(ctx: Ctx, id: string, b: SaveConnectorBody): Promise<ConnectorDetailDto> {
  await named(db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const d = await draftOf(tx, id);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval and can't change. Ask for it back to edit it.");
    await assertMaker(tx, ctx, d);
    if (specHash(d.spec) === specHash(b.spec)) return;
    await tx.update(connectorVersions).set({ spec: b.spec, updatedAt: sql`now()`, reviewComment: null }).where(eq(connectorVersions.id, d.id));
    if (!(await hasPublished(tx, id)) && c.name !== b.spec.name) await tx.update(connectors).set({ name: b.spec.name }).where(eq(connectors.id, id));
    await recordActivity(tx, ctx, { action: "integration.save", target: target(id, b.spec.name), after: { version: d.version, operations: b.spec.operations.length } });
  }));
  return connectorDetail(ctx, id);
}

/** POST …/{id}/draft/submit. */
export async function submitDraft(ctx: Ctx, id: string): Promise<ConnectorDetailDto> {
  await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const d = await draftOf(tx, id);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval already.");
    SpecSchema.parse(d.spec);
    await tx.update(connectorVersions).set({ status: "in_review", submittedBy: ctx.user.id, submittedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(connectorVersions.id, d.id));
    await recordActivity(tx, ctx, { action: "integration.submit", target: target(id, c.name), after: { version: d.version } });
  });
  return connectorDetail(ctx, id);
}

/** POST …/{id}/draft/discard (its maker only): the draft goes; a connector never published goes with it (null then). */
export async function discardDraft(ctx: Ctx, id: string): Promise<ConnectorDetailDto | null> {
  const gone = await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const d = await draftOf(tx, id);
    if (d.status !== "draft") throw new ApiError("invalid_state", "This version waits for approval. Send it back to discard it.");
    await assertMaker(tx, ctx, d);
    await tx.delete(connectorVersions).where(eq(connectorVersions.id, d.id));
    const last = !(await hasPublished(tx, id));
    if (last) await tx.delete(connectors).where(eq(connectors.id, id));
    await recordActivity(tx, ctx, { action: "integration.discard", target: target(id, c.name), before: { version: d.version } });
    return last;
  });
  return gone ? null : connectorDetail(ctx, id);
}

/** POST …/{id}/review/approve|reject. */
export async function reviewDraft(ctx: Ctx, id: string, b: ReviewVersionBody, how: "approve" | "reject"): Promise<ConnectorDetailDto> {
  await named(db.transaction(async (tx) => {
    await connectorOf(tx, id, true);
    const d = await draftOf(tx, id);
    const { blocked, overrideOnly } = reviewRule(ctx, d as VersionRow, canEdit(ctx), EDITORS);
    if (blocked) throw new ApiError(reviewCode(ctx, d as VersionRow), blocked);
    const comment = b.comment?.trim() || null;
    if (overrideOnly && (!b.override || !comment)) throw new ApiError("self_approval", "You made this version. A Superadmin publishes their own version only by override, with a reason.");
    const spec = d.spec as ConnectorSpec;
    if (how === "reject") {
      if (!comment) throw new ApiError("bad_request", "Say why it goes back.");
      await tx.update(connectorVersions).set({ status: "draft", reviewComment: comment, decidedBy: ctx.user.id, decidedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(connectorVersions.id, d.id));
      await recordActivity(tx, ctx, { action: "integration.reject", target: target(id, spec.name), after: { version: d.version, comment } });
      return;
    }
    await tx.update(connectorVersions).set({ status: "retired", updatedAt: sql`now()` }).where(and(eq(connectorVersions.connectorId, id), eq(connectorVersions.status, "published")));
    await tx.update(connectorVersions).set({
      status: "published", decidedBy: ctx.user.id, decidedAt: sql`now()`, reviewComment: overrideOnly ? null : comment, overrideReason: overrideOnly ? comment : null, updatedAt: sql`now()`,
    }).where(eq(connectorVersions.id, d.id));
    await tx.update(connectors).set({ name: spec.name }).where(eq(connectors.id, id));
    await recordActivity(tx, ctx, { action: "integration.publish", target: target(id, spec.name), after: { version: d.version, ...(overrideOnly ? { override: comment } : comment ? { comment } : {}) } });
  }));
  return connectorDetail(ctx, id);
}

/** The values of `b` to replace (a public key as PEM). */
const givenOf = (b: ReplaceSecretsBody): Secrets => ({ ...b, ...(b.publicKey ? { publicKey: publicKeyPem(b.publicKey) } : {}) });
const keysOf = (s: Secrets) => SECRET_KEYS.filter((k) => s[k]);
const only = (s: Secrets): Secrets => Object.fromEntries(SECRET_KEYS.flatMap((k) => (s[k] ? [[k, s[k]]] : [])));

/** Replaces `given` in the stored secrets of `env` (the others stay); a token asked with the old credentials goes with them. */
async function storeSecrets(tx: InTx, ctx: Ctx, id: string, env: Environment, given: Secrets): Promise<void> {
  const enc = encryptSecret(JSON.stringify({ ...(await secretsOf(tx, id, env)), ...only(given) }), secretsAad(id, env));
  await tx.insert(connectorSecrets).values({ connectorId: id, environment: env, secretEnc: enc, updatedBy: ctx.user.id })
    .onConflictDoUpdate({ target: [connectorSecrets.connectorId, connectorSecrets.environment], set: { secretEnc: enc, updatedBy: ctx.user.id, updatedAt: sql`now()` } });
  await tx.delete(connectorTokens).where(and(eq(connectorTokens.connectorId, id), eq(connectorTokens.environment, env)));
}

/** Production's credentials change waiting for review, locked; null when none. */
async function secretChangeOf(tx: InTx, id: string, env: Environment, lock = false) {
  const q = tx.select().from(connectorSecretChanges).where(and(eq(connectorSecretChanges.connectorId, id), eq(connectorSecretChanges.environment, env)));
  const [r] = lock ? await q.for("update") : await q;
  return r ?? null;
}
/** Only production's credentials change through review (DEC-053, review of 28 November 2026). */
const REVIEWED: readonly Environment[] = ["prod"];
const asVersion = (r: { makerId: string | null }) => ({ status: "in_review", makerId: r.makerId, submittedBy: r.makerId });

/**
 * PUT …/{id}/secrets: development replaces the values given at once; production adds them to its change waiting for
 * review (its maker's only: another manager's change is theirs until decided). The activity names which, never a value.
 */
export async function replaceSecrets(ctx: Ctx, id: string, b: ReplaceSecretsBody): Promise<ConnectorDetailDto> {
  const given = givenOf(b);
  await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    if (!REVIEWED.includes(b.environment)) {
      await storeSecrets(tx, ctx, id, b.environment, given);
      await recordActivity(tx, ctx, { action: "integration.secrets", target: target(id, c.name), after: { environment: b.environment, replaced: keysOf(given) } });
      return;
    }
    const cur = await secretChangeOf(tx, id, b.environment, true);
    if (cur) await assertMaker(tx, ctx, cur, "change");
    const next = { ...(cur ? (JSON.parse(decryptSecret(cur.secretEnc, secretChangeAad(id, b.environment))) as Secrets) : {}), ...only(given) };
    const row = { secretEnc: encryptSecret(JSON.stringify(next), secretChangeAad(id, b.environment)), replaced: keysOf(next), makerId: ctx.user.id };
    await tx.insert(connectorSecretChanges).values({ connectorId: id, environment: b.environment, ...row })
      .onConflictDoUpdate({ target: [connectorSecretChanges.connectorId, connectorSecretChanges.environment], set: { ...row, updatedAt: sql`now()` } });
    await recordActivity(tx, ctx, { action: "integration.secrets_submit", target: target(id, c.name), after: { environment: b.environment, replaced: keysOf(given) } });
  });
  return connectorDetail(ctx, id);
}

/** The environment of a credentials change route: one that takes review, else 404. */
export function reviewedEnv(env: string): Environment {
  if (!(REVIEWED as readonly string[]).includes(env)) throw notFound("change");
  return env as Environment;
}

/**
 * POST …/{id}/secrets/{env}/approve|reject: another manager applies the change (a Superadmin their own only by
 * override, with a reason) or drops it with a reason.
 */
export async function reviewSecretChange(ctx: Ctx, id: string, env: Environment, b: ReviewVersionBody, how: "approve" | "reject"): Promise<ConnectorDetailDto> {
  await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const ch = await secretChangeOf(tx, id, env, true);
    if (!ch) throw new ApiError("invalid_state", "No credentials change waits for approval.");
    const v = asVersion(ch);
    const { blocked, overrideOnly } = reviewRule(ctx, v, canEdit(ctx), EDITORS, "change");
    if (blocked) throw new ApiError(reviewCode(ctx, v), blocked);
    const comment = b.comment?.trim() || null;
    if (overrideOnly && (!b.override || !comment)) throw new ApiError("self_approval", "You made this change. A Superadmin applies their own only by override, with a reason.");
    const replaced = ch.replaced as string[];
    await tx.delete(connectorSecretChanges).where(and(eq(connectorSecretChanges.connectorId, id), eq(connectorSecretChanges.environment, env)));
    if (how === "reject") {
      if (!comment) throw new ApiError("bad_request", "Say why it goes back.");
      await recordActivity(tx, ctx, { action: "integration.secrets_reject", target: target(id, c.name), after: { environment: env, replaced, comment } });
      return;
    }
    await storeSecrets(tx, ctx, id, env, JSON.parse(decryptSecret(ch.secretEnc, secretChangeAad(id, env))) as Secrets);
    await recordActivity(tx, ctx, { action: "integration.secrets", target: target(id, c.name), after: { environment: env, replaced, ...(overrideOnly ? { override: comment } : comment ? { comment } : {}) } });
  });
  return connectorDetail(ctx, id);
}

/** POST …/{id}/secrets/{env}/discard: its maker drops the change. */
export async function discardSecretChange(ctx: Ctx, id: string, env: Environment): Promise<ConnectorDetailDto> {
  await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const ch = await secretChangeOf(tx, id, env, true);
    if (!ch) return;
    await assertMaker(tx, ctx, ch, "change");
    await tx.delete(connectorSecretChanges).where(and(eq(connectorSecretChanges.connectorId, id), eq(connectorSecretChanges.environment, env)));
    await recordActivity(tx, ctx, { action: "integration.secrets_discard", target: target(id, c.name), before: { environment: env, replaced: ch.replaced } });
  });
  return connectorDetail(ctx, id);
}

/** POST …/{id}/disable: turned off in an emergency, with a reason. */
export async function disableConnector(ctx: Ctx, id: string, b: DisableConnectorBody): Promise<ConnectorDetailDto> {
  await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const [done] = await tx.update(connectors).set({ disabledAt: sql`now()`, disabledReason: b.reason, disabledBy: ctx.user.id })
      .where(and(eq(connectors.id, id), isNull(connectors.disabledAt))).returning({ id: connectors.id });
    if (done) await recordActivity(tx, ctx, { action: "integration.disable", target: target(id, c.name), before: { disabled: false }, after: { disabled: true, reason: b.reason } });
  });
  return connectorDetail(ctx, id);
}
/** POST …/{id}/enable. */
export async function enableConnector(ctx: Ctx, id: string): Promise<ConnectorDetailDto> {
  await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id, true);
    const [done] = await tx.update(connectors).set({ disabledAt: null, disabledReason: null, disabledBy: null })
      .where(and(eq(connectors.id, id), isNotNull(connectors.disabledAt))).returning({ id: connectors.id });
    if (done) await recordActivity(tx, ctx, { action: "integration.enable", target: target(id, c.name), before: { disabled: true }, after: { disabled: false } });
  });
  return connectorDetail(ctx, id);
}

/** The connector's page, where a Try or a token check is made (the call log's origin link). */
const connectorHref = (id: string) => `/integrations/${id}`;
const tries = new RateLimiter("integration-try", 20, 60_000);
/** The version being worked on (open, else live): what Try it and Get token use. */
async function workingSpec(tx: InTx, id: string): Promise<{ name: string; spec: ConnectorSpec; version: number; disabled: string | null }> {
  const c = await connectorOf(tx, id);
  const { published, open } = await versionsOf(tx, id);
  const v = (open ?? published)!;
  return { name: c.name, spec: v.spec as ConnectorSpec, version: v.version, disabled: c.disabledAt ? c.disabledReason ?? "" : null };
}

/**
 * POST …/{id}/token-check: asks the environment's provider for a new token. Production takes only the published settings
 * (a draft's address is never sent the production secret); development the version being worked on. The provider's text is
 * never echoed; the activity keeps the environment and whether it worked.
 */
export async function tokenCheck(ctx: Ctx, id: string, b: TokenCheckBody): Promise<TokenCheckDto> {
  const wait = await tries.hit(ctx.user.id);
  if (wait !== null) throw tooManyAttempts(wait, retryText(wait));
  const w = await db.transaction(async (tx) => {
    const c = await connectorOf(tx, id);
    const { published, open } = await versionsOf(tx, id);
    const v = b.environment === "prod" ? published : open ?? published;
    return { name: c.name, spec: (v?.spec as ConnectorSpec | undefined) ?? null, version: v?.version ?? null, secrets: await secretsOf(tx, id, b.environment) };
  });
  let r: TokenCheckDto;
  if (!w.spec) r = { ok: false, expiresIn: null, message: "Publish the connector first: production uses only its published settings." };
  else {
    try {
      const call = { origin: { module: "integrations", kind: "token_check", refId: id, label: "Check token", href: connectorHref(id) }, actorId: ctx.user.id, connectorVersion: w.version, connectorName: w.name };
      const t = await accessToken(id, b.environment, w.spec.environments[b.environment], w.secrets ?? {}, call, true);
      r = { ok: true, expiresIn: t.expiresIn, message: `The provider gave a token that lasts ${t.expiresIn} s.` };
    } catch (e) {
      if (!(e instanceof NotSent)) throw e;
      r = { ok: false, expiresIn: null, message: e.message };
    }
  }
  await db.transaction((tx) => recordActivity(tx, ctx, { action: "integration.token_check", target: target(id, w.name), after: { environment: b.environment, ok: r.ok } }));
  return r;
}

/**
 * POST …/{id}/try: one operation of the version being worked on, to the dev environment only, with the typed body
 * (fixed values filled in). The answer is masked; an answer that can't be read is never echoed (its text is only in the
 * encrypted full call); the activity keeps the operation, outcome, status and external id.
 */
export async function tryOperation(ctx: Ctx, id: string, b: TryBody): Promise<TryDto> {
  const wait = await tries.hit(ctx.user.id);
  if (wait !== null) throw tooManyAttempts(wait, retryText(wait));
  const w = await db.transaction(async (tx) => ({ ...(await workingSpec(tx, id)), secrets: await secretsOf(tx, id, "dev") }));
  const op = w.spec.operations.find((o) => o.key === b.operation);
  if (!op) throw new ApiError("bad_request", "This connector has no such operation. Pick one of its operations.");
  const r = w.disabled !== null
    ? { outcome: "not_sent" as const, status: null, externalId: null, ms: 0, json: null, message: `This connector is turned off: ${w.disabled}`, filled: {} }
    : await sendOperation({
      connectorId: id, env: "dev", op, settings: w.spec.environments.dev, secrets: w.secrets, body: b.body,
      call: { origin: { module: "integrations", kind: "try", refId: id, label: op.name, href: connectorHref(id) }, actorId: ctx.user.id, connectorVersion: w.version, connectorName: w.name },
    });
  const success = r.json !== null && op.success ? String(readPath(r.json, op.success.field) ?? "") === op.success.equals : r.json !== null ? true : null;
  const ref = r.json !== null && op.reference ? readPath(r.json, op.reference) : null;
  await db.transaction((tx) => recordActivity(tx, ctx, {
    action: "integration.try", target: target(id, w.name), after: { operation: op.key, outcome: r.outcome, status: r.status, externalId: r.externalId },
  }));
  return {
    ok: r.outcome === "ok" && success !== false, outcome: r.outcome, status: r.status, ms: r.ms, externalId: r.externalId, success,
    reference: ref === null || ref === undefined ? null : String(ref), response: r.json === null ? null : maskTree(r.json, op.masked), message: r.message,
    filled: r.filled,
  };
}

const OPEN_AFTER = 5, OPEN_MS = 60_000;
/** A failure before any answer that says the provider (or the way to it) is down, as opposed to a refusal. */
const transportFailed = (r: SendResult) => (r.outcome === "not_sent" && /couldn't be reached|certificate|No token from the provider/.test(r.message)) || (r.outcome === "timeout" && r.status === null);

/** What callOperation answers: the send's result, whether the operation's success rule held, the provider's reference. */
export type CallResult = SendResult & { success: boolean | null; reference: string | null };

/**
 * For another module: one call of operation `operationKey` of the connector's live version, to its active
 * environment, with `body` (fixed and auto values filled in), logged with the caller's origin and actor. Never throws
 * for the provider: a connector turned off, an open circuit or no such operation is not sent. The circuit: 5 transport
 * failures in a row stop calls to that environment for 60 s; any answer closes it.
 */
export async function callOperation(i: { connectorId: string; operationKey: string; body: unknown; origin: CallOrigin; actorId: string | null; onBehalfOf?: string | null }): Promise<CallResult> {
  const w = await db.transaction(async tx => {
    const [c] = await tx.select().from(connectors).where(eq(connectors.id, i.connectorId));
    if (!c) return null;
    const { published } = await versionsOf(tx, c.id);
    if (!published) return null;
    const spec = published.spec as ConnectorSpec;
    const op = spec.operations.find(op => op.key === i.operationKey);
    return { op, c, version: published.version, env: spec.active, settings: spec.environments[spec.active],
      ...await captureTransport(tx, c.id, spec.active) };
  });
  if (!w) return notSent("This connector has no published version.");
  if (!w.op) return notSent("The connector's live version has no such operation.");
  if (w.c.disabledAt) return notSent(`This connector is turned off: ${w.c.disabledReason ?? ""}`.trim());
  return sendCaptured({ ...w, op: w.op, connectorId: i.connectorId, body: i.body,
    call: { origin: i.origin, actorId: i.actorId, onBehalfOf: i.onBehalfOf, connectorVersion: w.version, connectorName: w.c.name } });
}

const notSent = (message: string): CallResult => ({ outcome: "not_sent", status: null, externalId: null, ms: 0, json: null, raw: null, message, filled: {}, success: null, reference: null });

export async function captureTransport(tx: InTx, connectorId: string, env: Environment) {
  const [k] = await tx.select().from(connectorCircuits).where(and(eq(connectorCircuits.connectorId, connectorId), eq(connectorCircuits.environment, env)));
  return { open: !!k?.openUntil && k.openUntil > new Date(), secrets: await secretsOf(tx, connectorId, env) };
}

/** Uses only the captured endpoint, credentials and operation. Global and bound calls share transport and circuit handling. */
export async function sendCaptured(i: { connectorId: string; env: Environment; op: OperationSpec; settings: EnvironmentSettings;
  secrets: Secrets | null; body: unknown; open: boolean; call: CallMeta; maskedTargetPaths?: readonly string[] }): Promise<CallResult> {
  const { env, op } = i;
  if (i.open) {
    const result = notSent("The provider is unreachable: calls paused for 60 s.");
    if (i.call.scope) new CallDraft({ connectorId: i.connectorId, env, meta: i.call, operationKey: op.key, method: op.method,
      baseUrl: i.settings.baseUrl, path: op.path }).finish(result);
    return result;
  }
  const r = await sendOperation(i);
  const failed = transportFailed(r);
  await db.insert(connectorCircuits).values({ connectorId: i.connectorId, environment: env, failures: failed ? 1 : 0, openUntil: null })
    .onConflictDoUpdate({
      target: [connectorCircuits.connectorId, connectorCircuits.environment],
      set: failed
        ? { failures: sql`${connectorCircuits.failures} + 1`, openUntil: sql`case when ${connectorCircuits.failures} + 1 >= ${OPEN_AFTER} then now() + ${`${OPEN_MS} milliseconds`}::interval else ${connectorCircuits.openUntil} end` }
        : { failures: 0, openUntil: null },
    });
  // the count starts again once the circuit opened, so the next 5 failures after the pause open it again
  if (failed) await db.update(connectorCircuits).set({ failures: 0 }).where(and(eq(connectorCircuits.connectorId, i.connectorId), eq(connectorCircuits.environment, env), sql`${connectorCircuits.failures} >= ${OPEN_AFTER}`));
  const success = r.json !== null && op.success ? String(readPath(r.json, op.success.field) ?? "") === op.success.equals : r.json !== null ? true : null;
  const ref = r.json !== null && op.reference ? readPath(r.json, op.reference) : null;
  return { ...r, json: r.json === null ? null : r.json, success, reference: ref === null || ref === undefined ? null : String(ref) };
}
