import { afterEach, beforeEach, expect, it } from "bun:test";
import { activity } from "../../../audit";
import { notificationEvents } from "../../../notifications";
import { runJanitor } from "../../../../db/janitor";
import { boss, ensureQueues, QUEUES, QUEUE_OPTIONS, startWorker } from "../../../../kernel/jobs";
import { failOnCommit } from "../../../../../test/helpers/db";
import { call, signIn } from "../../../../../test/helpers/app";
import { fixture, scopedUser } from "./fixture";
import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../../../../kernel/db";
import { endSession, resolveSession } from "../../../auth";
import { callsLogged, callBoundOperation, connectorCalls, connectorSpaceBindings } from "../../../integrations";
import { spaceMembers } from "../../../spaces";
import { mappingExecutions } from "../../schema";
import { executeMapping } from "../../worker";
import { rolePermissions } from "../../../rbac";

let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  f = await fixture();
});
afterEach(() => f.provider.stop());
it("queues one explicitly requested development execution and rejects a changed command under its key", async () => {
  const { path, revision } = await f.create();
  expect((await call("POST", path + "/submit", { token: f.token, body: { revision, subjectId: f.subjectId } })).status).toBe(200);
  expect(
    (await call("POST", path + "/review/approve", { token: f.token, body: { revision: 2, override: true, comment: "Fixture review" } }))
      .status,
  ).toBe(200);
  const post = (change: object = {}) =>
    call("POST", path + "/test", { token: f.token, body: { idempotencyKey: "click", subjectId: f.subjectId, ...change } });
  expect((await post({ environment: "prod" })).status).toBe(400);
  const [a, b] = await Promise.all([post(), post()]);
  expect([a.status, b.status]).toEqual([202, 202]);
  expect(await a.json()).toEqual(await b.json());
  expect((await post({ subjectId: Bun.randomUUIDv7() })).status).toBe(409);
  expect(f.provider.calls).toHaveLength(0);
});

async function queued() {
  const published = await f.publish(),
    body = { subjectId: f.subjectId, idempotencyKey: "same" };
  const q = await call("POST", published.path + "/test", { token: f.token, body });
  expect(q.status).toBe(202);
  const { id } = (await q.json()) as { id: string };
  const job = { spaceId: f.spaceId, executionId: id };
  const read = async () => (await db.select().from(mappingExecutions).where(eq(mappingExecutions.id, id)))[0]!;
  return { ...published, id, job, read, body };
}
it("retains the first execution and version when a newer publication is selected", async () => {
  const q = await queued();
  const draft = (await (await call("POST", f.url + "/" + q.mappingId + "/draft", { token: f.token })).json()) as {
    id: string;
    revision: number;
  };
  const path = f.url + "/" + q.mappingId + "/versions/" + draft.id;
  await f.approve(path, draft.revision);
  for (const versionPath of [q.path, path]) {
    const replay = await call("POST", versionPath + "/test", { token: f.token, body: q.body });
    expect(replay.status).toBe(202);
    expect(await replay.json()).toMatchObject({ id: q.id, versionId: q.versionId });
  }
  expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
  expect(await db.select().from(mappingExecutions)).toHaveLength(1);
});
it("executes once after sign-out, correlates the operation independently of the token, and redacts source evidence", async () => {
  const q = await queued();
  await endSession((await resolveSession(f.token))!.sid);
  await Promise.all([executeMapping(db, q.job), executeMapping(db, q.job)]);
  await executeMapping(db, q.job);
  await callsLogged();
  const result = await q.read();
  expect(result.status).toBe("succeeded");
  expect(f.provider.calls).toEqual(["/ok"]);
  const evidence = await db.select().from(connectorCalls).where(eq(connectorCalls.executionId, q.id));
  expect(evidence).toHaveLength(2);
  expect(evidence.find((r) => r.operationKey === null)?.id).not.toBe(result.operationCallId);
  expect(evidence.find((r) => r.operationKey === "send")).toMatchObject({
    id: result.operationCallId,
    spaceId: f.spaceId,
    mappingVersionId: q.versionId,
    requestMasked: { account: "••••" },
  });
  const token = await signIn("superadmin");
  const detail = f.url + "/" + q.mappingId + "/executions/" + q.id;
  expect(await (await call("GET", detail, { token })).json()).toMatchObject({ operationCallId: result.operationCallId });
  await db.update(connectorCalls).set({ mappingVersionId: Bun.randomUUIDv7() }).where(eq(connectorCalls.id, result.operationCallId));
  expect(await (await call("GET", detail, { token })).json()).toMatchObject({ operationCallId: null });
  expect((await call("GET", "/v1/integrations/calls/" + result.operationCallId, { token })).status).toBe(404);
});

it.each(["binding", "subject"] as const)("rechecks the current %s before dispatch", async (reason) => {
  const q = await queued();
  if (reason === "binding")
    await db.update(connectorSpaceBindings).set({ enabled: false }).where(eq(connectorSpaceBindings.id, f.binding.id));
  else await db.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, f.spaceId), eq(spaceMembers.userId, f.subjectId)));
  await executeMapping(db, q.job);
  expect((await q.read()).status).toBe("failed");
  expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
});
it("keeps a lost or unreadable provider reply unknown across redeliveries", async () => {
  f.provider.stop();
  f = await fixture("/html");
  const q = await queued();
  await executeMapping(db, q.job);
  expect((await q.read()).status).toBe("unknown");
  await executeMapping(db, q.job);
  expect(f.provider.calls).toEqual(["/html"]);
});
it("uses the supplied worker pool and sends nothing when the commit of its fence fails", async () => {
  const q = await queued(),
    row = await q.read();
  const pool = new SQL(process.env.DATABASE_URL!, { max: 1, connection: { application_name: "mapping-fence-fixture" } });
  const worker = drizzle({ client: pool });
  try {
    let fencePool = "";
    await expect(
      callBoundOperation(
        {
          workerUserId: f.subjectId,
          spaceId: f.spaceId,
          mappingId: q.mappingId,
          mappingVersionId: q.versionId,
          executionId: q.id,
          bindingId: f.binding.id,
          expectedConnectorVersionId: f.connectorVersionId,
          expectedSchemaHash: f.spec.operation.schemaHash,
          operationKey: "send",
          environment: "dev",
          body: { account: "fixture" },
          maskedTargetPaths: ["account"],
          origin: row.origin,
          operationCallId: row.operationCallId,
          beforeDispatch: async (tx) => {
            fencePool = (await tx.execute<{ name: string }>(sql`select current_setting('application_name') as name`))[0]!.name;
            await failOnCommit(tx);
            await tx.update(mappingExecutions).set({ status: "running" }).where(eq(mappingExecutions.id, q.id));
          },
        },
        worker,
      ),
    ).rejects.toThrow();
    expect(fencePool).toBe("mapping-fence-fixture");
    expect((await q.read()).status).toBe("queued");
    expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
  } finally {
    await pool.close();
  }
});

it("never resends a successful operation to replace missing call evidence", async () => {
  const q = await queued(),
    row = await q.read();
  await db.insert(connectorCalls).values({
    id: row.operationCallId,
    connectorId: f.binding.connectorId,
    connectorName: "Existing evidence",
    environment: "dev",
    method: "POST",
    host: "fixture",
    path: "/existing",
    startedAt: new Date(),
    durationMs: 1,
    outcome: "ok",
    origin: row.origin,
  });
  await executeMapping(db, q.job);
  await callsLogged();
  expect((await q.read()).status).toBe("succeeded");
  const detail = f.url + "/" + q.mappingId + "/executions/" + q.id;
  expect(await (await call("GET", detail, { token: f.token })).json()).toMatchObject({ operationCallId: null });
  await executeMapping(db, q.job);
  expect(f.provider.calls).toEqual(["/ok"]);
});
it("refuses a queued developer test after the actor loses the scoped test grant", async () => {
  const draft = await f.publish(),
    actor = await scopedUser(f.spaceId, "viewer", ["mapping.view", "mapping.test"]);
  const res = await call("POST", draft.path + "/test", { token: actor.token, body: { idempotencyKey: "revoked", subjectId: f.subjectId } });
  expect(res.status).toBe(202);
  const { id } = (await res.json()) as { id: string };
  await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, actor.role), eq(rolePermissions.permission, "mapping.test")));
  await executeMapping(db, { spaceId: f.spaceId, executionId: id });
  expect((await db.select().from(mappingExecutions).where(eq(mappingExecutions.id, id)))[0]!.status).toBe("failed");
  expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
});

it("makes the running attempt visible to another connection by the time the token server receives the first packet", async () => {
  f.provider.stop();
  let observed: string | undefined;
  f = await fixture("/ok", async () => {
    const [row] = await db.select({ status: mappingExecutions.status }).from(mappingExecutions);
    observed = row?.status;
  });
  const q = await queued();
  await executeMapping(db, q.job);
  expect(observed).toBe("running");
  expect((await q.read()).status).toBe("succeeded");
});

it("rejects a caller transaction as the network fence owner", async () => {
  const q = await queued(),
    row = await q.read();
  await db.transaction(async (tx) => {
    const command = {
      workerUserId: f.subjectId,
      spaceId: f.spaceId,
      mappingId: q.mappingId,
      mappingVersionId: q.versionId,
      executionId: q.id,
      bindingId: f.binding.id,
      expectedConnectorVersionId: f.connectorVersionId,
      expectedSchemaHash: f.spec.operation.schemaHash,
      operationKey: "send",
      environment: "dev" as const,
      body: { account: "fixture" },
      maskedTargetPaths: ["account"],
      origin: row.origin,
      operationCallId: row.operationCallId,
      beforeDispatch: async () => {},
    };
    // @ts-expect-error A savepoint cannot commit the caller's outer transaction before network I/O.
    await expect(callBoundOperation(command, tx)).rejects.toThrow("top-level");
  });
  expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
});

it("refuses an unrelated or unpublished URL version even when an execution key already exists", async () => {
  const q = await queued(),
    base = f.url + "/" + q.mappingId;
  const draft = (await (await call("POST", base + "/draft", { token: f.token })).json()) as { id: string };
  const testVersion = (id: string) => call("POST", base + "/versions/" + id + "/test", { token: f.token, body: q.body });
  expect((await testVersion(Bun.randomUUIDv7())).status).toBe(404);
  expect((await testVersion(draft.id)).status).toBe(409);
  expect((await testVersion(q.versionId)).status).toBe(202);
});

async function finishEvidence(mappingId: string) {
  const audits = await db
    .select()
    .from(activity)
    .where(and(eq(activity.targetId, mappingId), eq(activity.action, "mapping.finish")));
  const events = await db.select().from(notificationEvents).where(eq(notificationEvents.subjectId, mappingId));
  return {
    audits: audits.map((r) => (r.after as { status: string }).status),
    notifications: events.map((r) => r.type).filter((t) => ["mapping.succeeded", "mapping.failed", "mapping.unknown"].includes(t)),
  };
}
it.each([
  { expired: false, during: "running", outcome: "succeeded" },
  { expired: true, during: "unknown", outcome: "unknown" },
])(
  "publishes one terminal outcome when delivery overlaps the provider call (lease expired: $expired)",
  async ({ expired, during, outcome }) => {
    const atProvider = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    f.provider.stop();
    f = await fixture("/ok", undefined, async () => {
      atProvider.resolve();
      await release.promise;
    });
    const q = await queued();
    const pool = new SQL(process.env.DATABASE_URL!, { max: 1 });
    const worker = drizzle({ client: pool });
    const active = executeMapping(worker, q.job);
    try {
      await atProvider.promise;
      expect((await q.read()).attemptId).toBeString();
      await executeMapping(worker, q.job);
      const queue = await boss(),
        [job] = await queue.findJobs(QUEUES.mappingExecute, { key: q.id });
      await queue.deleteJob(QUEUES.mappingExecute, job!.id);
      if (expired)
        await db
          .update(mappingExecutions)
          .set({ checkAfter: new Date(0) })
          .where(eq(mappingExecutions.id, q.id));
      await runJanitor();
      expect((await q.read()).status).toBe(during);
      expect(await finishEvidence(q.mappingId)).toEqual(
        expired ? { audits: ["unknown"], notifications: ["mapping.unknown"] } : { audits: [], notifications: [] },
      );
    } finally {
      release.resolve();
      await active.finally(() => pool.close());
    }
    await runJanitor();
    expect((await q.read()).status).toBe(outcome);
    expect(await finishEvidence(q.mappingId)).toEqual({ audits: [outcome], notifications: ["mapping." + outcome] });
    expect(f.provider.calls).toEqual(["/ok"]);
  },
);
it.each(["queued", "running"] as const)(
  "recovers a %s execution after the owning queue job exhausts its real final delivery",
  async (state) => {
    const name = QUEUES.mappingExecute,
      queue = await boss();
    await queue.deleteAllJobs(name);
    await ensureQueues({ ...QUEUE_OPTIONS, [name]: { retryLimit: 2, retryDelay: 0, expireInSeconds: 1 } });
    const arrived = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const unavailable = new SQL(process.env.DATABASE_URL!, { max: 1 });
    const failedPool = drizzle({ client: unavailable });
    await unavailable.close();
    let child: ReturnType<typeof Bun.spawn> | undefined;
    try {
      f.provider.stop();
      f = await fixture("/ok", undefined, async () => {
        arrived.resolve();
        await release.promise;
      });
      const q = await queued();
      for (let attempt = 0; attempt < 3; attempt++) {
        const [job] = await queue.fetch(name, { includeMetadata: true, ignoreStartAfter: true });
        expect(job).toMatchObject({ state: "active", retryCount: attempt, retryLimit: 2, expireInSeconds: 1, data: q.job });
        if (attempt === 2 && state === "running") {
          child = Bun.spawn(["bun", "test/helpers/mapping-worker.ts", JSON.stringify({ id: job!.id, data: job!.data })], {
            env: process.env,
            stdout: "ignore",
            stderr: "inherit",
          });
          await Promise.race([
            arrived.promise,
            child.exited.then((code) => {
              throw new Error("worker exited before provider receipt: " + code);
            }),
          ]);
          expect((await q.read()).status).toBe("running");
          child.kill("SIGKILL");
          await child.exited;
          release.resolve();
          const stop = await startWorker({}, { superviseSeconds: 1 });
          try {
            const deadline = Date.now() + 12000;
            while (Date.now() < deadline && (await queue.findJobs(name, { id: job!.id }))[0]?.state === "active")
              await Bun.sleep(100);
          } finally {
            await stop();
          }
        } else {
          // pg-boss settles an attempt that fails before the worker can read the execution or acquire the fence.
          await expect(executeMapping(failedPool, job!.data)).rejects.toThrow();
          await queue.fail(name, job!, "fixture pre-dispatch database failure");
        }
        const [after] = await queue.findJobs(name, { id: job!.id });
        expect(after?.state).toBe(attempt === 2 ? "failed" : "retry");
      }
      expect((await q.read()).status).toBe(state);
      if (state === "running") {
        // A terminal queue row alone does not invalidate a live dispatch lease.
        await runJanitor();
        expect((await q.read()).status).toBe("running");
        await db
          .update(mappingExecutions)
          .set({ checkAfter: new Date(0) })
          .where(eq(mappingExecutions.id, q.id));
      }
      await runJanitor();
      await runJanitor();
      const outcome = state === "running" ? "unknown" : "failed";
      expect((await q.read()).status).toBe(outcome);
      expect(await finishEvidence(q.mappingId)).toEqual({ audits: [outcome], notifications: ["mapping." + outcome] });
      expect(f.provider.calls).toHaveLength(state === "running" ? 1 : 0);
    } finally {
      release.resolve();
      child?.kill();
      if (child) await child.exited;
      await ensureQueues();
    }
  },
  20000,
);
