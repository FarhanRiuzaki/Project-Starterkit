import { afterEach, beforeEach, expect, it } from "bun:test";
import { and, eq } from "drizzle-orm";
import { call, signIn } from "../../../../../test/helpers/app";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { boss, QUEUES } from "../../../../kernel/jobs";
import { db } from "../../../../kernel/db";
import { endSession, currentMutationActor, resolveSession, type Ctx } from "../../../auth";
import { projects } from "../../../projects";
import { withSpace } from "../../../spaces";
import { runMapping } from "../../index";
import { mappings, mappingVersions, mappingExecutions } from "../../schema";
import { rolePermissions } from "../../../rbac";
import { holdTx, lockWaiters } from "../../../../../test/helpers/db";
import { scopedUser, fixture } from "./fixture";

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  f = await fixture();
});
afterEach(() => f.provider.stop());

it("commits the owning module's business row, execution and job together after the live owner permission check", async () => {
  const { mappingId } = await f.publish(),
    refId = Bun.randomUUIDv7();
  const cmd = {
    spaceId: f.spaceId,
    mappingId,
    subjectId: f.subjectId,
    environment: "dev" as const,
    idempotencyKey: "owner",
    origin: { module: "fixture", kind: "create", refId, label: "Local fixture", href: null },
  };
  const business = async (token: string, rollback = false) => {
    const ctx: Ctx = { ...(await resolveSession(token))!, requestId: "fixture", client: { ip: "unknown", ua: "test" } };
    return db.transaction(async (tx) => {
      const actor = await currentMutationActor(tx, ctx, "project.create", "request");
      await tx.insert(projects).values({ id: refId, name: "Fixture business transaction" });
      const result = await runMapping(tx, actor, cmd);
      if (rollback) throw new Error("fixture rollback");
      return result;
    });
  };
  const counts = async () => [
    (await db.select().from(projects).where(eq(projects.id, refId))).length,
    (await db.select().from(mappingExecutions)).length,
    (await (await boss()).findJobs(QUEUES.mappingExecute)).length,
  ];
  const initial = await counts();
  await expect(business(await signIn("viewer"))).rejects.toMatchObject({ code: "forbidden" });
  expect(await counts()).toEqual(initial);
  await expect(business(f.token, true)).rejects.toThrow("fixture rollback");
  expect(await counts()).toEqual(initial);
  expect(await business(f.token)).toMatchObject({ status: "queued" });
  expect(await counts()).toEqual(initial.map((n) => n + 1));
  expect(f.provider.calls).toHaveLength(0);
});
it("enforces forced space scope on all new tables and refuses deletion of a referenced binding", async () => {
  const { path } = await f.publish();
  expect((await call("POST", path + "/test", { token: f.token, body: { subjectId: f.subjectId, idempotencyKey: "rls" } })).status).toBe(
    202,
  );
  expect((await call("DELETE", `/v1/spaces/${f.spaceId}/integration-bindings/${f.binding.id}`, { token: f.token })).status).toBe(409);
  await db.transaction(async (tx) => {
    await asAppRole(tx);
    for (const [space, count] of [
      [Bun.randomUUIDv7(), 0],
      [f.spaceId, 1],
    ] as const) {
      await withSpace(
        { spaceIds: [space], userId: f.subjectId },
        async (scoped) => {
          for (const table of [mappings, mappingVersions, mappingExecutions])
            expect(await scoped.select({ id: table.id }).from(table)).toHaveLength(count);
        },
        tx,
      );
    }
  });
});

it.each(["session", "grant"] as const)("rechecks the request's %s after the mapping lock is acquired", async (kind) => {
  const { mappingId } = await f.create(),
    actor = await scopedUser(f.spaceId, "viewer", ["mapping.view", "mapping.edit"]);
  const session = (await resolveSession(actor.token))!;
  const lock = await holdTx((tx) => tx.select({ id: mappings.id }).from(mappings).where(eq(mappings.id, mappingId)).for("update"));
  try {
    const pending = call("PATCH", f.url + "/" + mappingId, { token: actor.token, body: { archived: true } });
    expect(await lockWaiters(1, "%for update%")).toBe(true);
    await lock.commit(async (tx) => {
      if (kind === "session") await endSession(session.sid, tx);
      else
        await tx.delete(rolePermissions).where(and(eq(rolePermissions.roleId, actor.role), eq(rolePermissions.permission, "mapping.edit")));
    });
    expect((await pending).status).toBe(kind === "session" ? 401 : 403);
    expect((await db.select().from(mappings).where(eq(mappings.id, mappingId)))[0]!.archived).toBe(false);
  } finally {
    await lock.rollback().catch(() => {});
  }
});
