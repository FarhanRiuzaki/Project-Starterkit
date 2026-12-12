import { and, eq, ilike } from "drizzle-orm";
import type {
  CreateReportDestinationBody,
  ReportDestinationListQuery,
  UpdateReportDestinationBody,
} from "@starterkit/shared/contracts/reports";
import { reportConfig } from "../../kernel/config";
import { decryptSecret, encryptSecret, hashToken } from "../../kernel/crypto";
import type { InTx } from "../../kernel/db";
import { ApiError, notFound } from "../../kernel/errors";
import { likeEscape, one, pageQuery, sortSql } from "../../kernel/pagination";
import { recordActivity } from "../audit";
import { currentMutationActor, type Ctx } from "../auth";
import { spaces, withSpace } from "../spaces";
import { reportAccess, scopeOf } from "./file-access";
import { reportDestinations as dest, type Endpoint } from "./schema";

type Destination = typeof dest.$inferSelect;
export const deliveryScope = <T>(ctx: Ctx, run: (tx: InTx) => Promise<T>) =>
  withSpace({ spaceIds: [ctx.space!.id], userId: ctx.user.id }, run);
type Address = Omit<Endpoint, "accountBinding" | "revision">;
function address(d: Address): Address {
  const { name, host, port, directory, fingerprint } = d;
  return { name, host, port, directory, fingerprint };
}
// Bind the original remote account without copying a credential into the send history.
export function snapshot(d: Destination): Endpoint {
  return { ...address(d), revision: d.revision, accountBinding: hashToken(d.username).toString("hex") };
}
const sameAddress = (a: Address, b: Address) =>
  a.host === b.host && a.port === b.port && a.directory === b.directory && a.fingerprint === b.fingerprint;
export const sameEndpoint = (a: Endpoint, b: Endpoint) => sameAddress(a, b) && a.accountBinding === b.accountBinding;
export function allowHost(host: string) {
  if (!reportConfig().REPORT_SFTP_ALLOWED_HOSTS.includes(host))
    throw new ApiError("bad_request", "This SFTP host is outside the configured allowlist.");
}
const dto = (d: Destination) => ({ ...address(d), id: d.id, revision: d.revision });
const aad = (spaceId: string, id: string) => "report:sftp:" + spaceId + ":" + id;
export function destinationCredentials(d: Destination) {
  if (!d.username.startsWith("v2:") || !d.secretEnc?.startsWith("v2:")) throw new ApiError("invalid_state");
  const context = aad(d.spaceId, d.id);
  return { username: decryptSecret(d.username, context + ":username"), password: decryptSecret(d.secretEnc, context + ":password") };
}
export async function activeSpace(tx: InTx, spaceId: string) {
  const [s] = await tx.select({ status: spaces.status }).from(spaces).where(eq(spaces.id, spaceId)).for("share");
  if (!s || s.status === "archived") throw new ApiError("space_archived");
}
export async function destinationRow(tx: InTx, spaceId: string, id: string, lock = false) {
  const q = tx
    .select()
    .from(dest)
    .where(and(eq(dest.spaceId, spaceId), eq(dest.id, id), eq(dest.deleted, false)));
  const [d] = lock ? await q.for("update") : await q.for("share");
  if (!d) throw notFound("report destination");
  return d;
}
async function requireAccess(tx: InTx, ctx: Ctx, manage: boolean) {
  const who = await currentMutationActor(tx, ctx, manage ? "integration.manage" : null, "request");
  if (!(await reportAccess(tx, scopeOf(ctx))).can(manage ? "report.destination_manage" : "report.deliver")) throw new ApiError("forbidden");
  return who;
}
export function destinationPage(ctx: Ctx, q: ReportDestinationListQuery, manage: boolean) {
  return deliveryScope(ctx, async (tx) => {
    await requireAccess(tx, ctx, manage);
    const where = and(
      eq(dest.spaceId, ctx.space!.id),
      eq(dest.deleted, false),
      q.destinationId ? eq(dest.id, q.destinationId) : undefined,
      q.q ? ilike(dest.name, "%" + likeEscape(q.q) + "%") : undefined
    );
    return pageQuery({
      rows: tx.select().from(dest).where(where).$dynamic(),
      count: tx.select(one).from(dest).where(where).$dynamic(),
      orderBy: sortSql(q.sort, { name: dest.name }, "name", dest.id),
      query: q,
      on: tx,
      map: (d) => (manage ? dto(d) : { id: d.id, name: d.name, revision: d.revision, host: d.host, port: d.port, directory: d.directory }),
    });
  });
}
export function createDestination(ctx: Ctx, input: CreateReportDestinationBody) {
  return deliveryScope(ctx, async (tx) => {
    const actor = await requireAccess(tx, ctx, true),
      spaceId = ctx.space!.id,
      id = Bun.randomUUIDv7();
    await activeSpace(tx, spaceId);
    allowHost(input.host);
    const [d] = await tx
      .insert(dest)
      .values({
        ...address(input),
        id,
        spaceId,
        username: encryptSecret(input.username, aad(spaceId, id) + ":username"),
        secretEnc: encryptSecret(input.password, aad(spaceId, id) + ":password"),
      })
      .returning();
    await recordActivity(tx, actor, {
      action: "report.destination_create",
      target: { type: "report_destination", id, label: "Report destination" },
      after: { revision: 1 },
    });
    return dto(d!);
  });
}
export function changeDestination(ctx: Ctx, id: string, input?: UpdateReportDestinationBody) {
  return deliveryScope(ctx, async (tx) => {
    const spaceId = ctx.space!.id,
      d = await destinationRow(tx, spaceId, id, true),
      actor = await requireAccess(tx, ctx, true);
    await activeSpace(tx, spaceId);
    if (input && input.revision !== d.revision) throw new ApiError("invalid_state", "Reload the latest destination settings.");
    if (input) {
      allowHost(input.host);
      if (!!input.username !== !!input.password || (!sameAddress(d, input) && !input.password))
        throw new ApiError("bad_request", "Enter both the username and password for the changed endpoint.");
    }
    const revision = d.revision + 1;
    const username =
      input?.username && input.username !== destinationCredentials(d).username
        ? encryptSecret(input.username, aad(spaceId, id) + ":username")
        : d.username;
    const [next] = await tx
      .update(dest)
      .set(
        input
          ? {
              ...address(input),
              revision,
              username,
              secretEnc: input.password ? encryptSecret(input.password, aad(spaceId, id) + ":password") : d.secretEnc,
            }
          : { revision, deleted: true, username: "", secretEnc: null }
      )
      .where(and(eq(dest.spaceId, spaceId), eq(dest.id, id)))
      .returning();
    await recordActivity(tx, actor, {
      action: input ? "report.destination_update" : "report.destination_delete",
      target: { type: "report_destination", id, label: "Report destination" },
      after: { revision },
    });
    return input ? dto(next!) : { ok: true };
  });
}
