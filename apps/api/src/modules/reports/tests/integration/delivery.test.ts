import { expect, it, spyOn } from "bun:test";
import { ReportSendDto } from "@starterkit/shared/contracts/reports";
import { call, signIn } from "../../../../../test/helpers/app";
import { asAppRole } from "../../../../../test/helpers/app-role";
import { fileFixture } from "./file-fixture";

it("creates an allowlisted space destination without returning its credential", async () => {
  const f = await fileFixture();
  const previous = process.env.REPORT_SFTP_ALLOWED_HOSTS;
  process.env.REPORT_SFTP_ALLOWED_HOSTS = "127.0.0.1";
  try {
    const token = await signIn("superadmin");
    const password = crypto.randomUUID();
    const res = await call("POST", f.base + "/destinations", {
      token,
      body: {
        name: "Local SFTP",
        host: "127.0.0.1",
        port: 22,
        directory: "/reports",
        username: "reports",
        fingerprint: "SHA256:" + Buffer.alloc(32).toString("base64").replace(/=+$/, ""),
        password,
      },
    });
    expect(res.status).toBe(201);
    const result = await res.text();
    expect(result).not.toContain(password);
    expect(JSON.parse(result)).not.toHaveProperty("username");
  } finally {
    if (previous === undefined) delete process.env.REPORT_SFTP_ALLOWED_HOSTS;
    else process.env.REPORT_SFTP_ALLOWED_HOSTS = previous;
    await f.cleanup();
  }
});

import { Client } from "ssh2";
import pino from "pino";
import { log } from "../../../../kernel/log";
import { join } from "node:path";
import { unlink } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { localSftp } from "../../../../../test/helpers/report-sftp";
import { db } from "../../../../kernel/db";
import { activity } from "../../../audit";
import { rolePermissions } from "../../../rbac";
import { withSpace } from "../../../spaces";
import { recoverDeliveries, sendReport } from "../../delivery";
import { makeReport } from "../../make";
import { reportDestinations, reportFiles, reportSends } from "../../schema";

async function setupDelivery() {
  const f = await fileFixture(),
    remote = await localSftp(),
    previous = process.env.REPORT_SFTP_ALLOWED_HOSTS;
  process.env.REPORT_SFTP_ALLOWED_HOSTS = remote.input.host;
  const superadmin = await signIn("superadmin"),
    scope = { spaceIds: [f.spaceId], userId: null };
  await db.insert(rolePermissions).values({ roleId: f.roleId, permission: "report.deliver" });
  await f.activate();
  const { id: fileId } = (await (await f.request()).json()) as { id: string };
  await makeReport(db, { spaceId: f.spaceId, fileId });
  const url = f.base + "/destinations",
    sendUrl = f.base + "/files/" + fileId + "/send";
  const create = (body: unknown, token = superadmin) => call("POST", url, { token, body });
  const res = await create(remote.input);
  expect(res.status).toBe(201);
  const { id: destinationId } = (await res.json()) as { id: string };
  let currentRevision = 1;
  const send = (key = crypto.randomUUID(), token = f.token, destinationRevision = currentRevision) =>
    call("POST", sendUrl, { token, body: { destinationId, destinationRevision, idempotencyKey: key } });
  const reserve = async () => {
    const result = await send();
    expect(result.status).toBe(202);
    return ((await result.json()) as { id: string }).id;
  };
  const run = (sendId: string, checkId?: string) => sendReport(db, { spaceId: f.spaceId, sendId, checkId });
  const row = async (id: string) => (await withSpace(scope, (tx) => tx.select().from(reportSends).where(eq(reportSends.id, id))))[0]!;
  const change = async (body: unknown) => {
    const res = await call("PATCH", url + "/" + destinationId, { token: superadmin, body });
    if (res.ok) currentRevision = ((await res.clone().json()) as { revision: number }).revision;
    return res;
  };
  return {
    f,
    remote,
    superadmin,
    scope,
    fileId,
    create,
    send,
    reserve,
    run,
    row,
    history: async (id: string, token = f.token) => {
      const result = await call("GET", f.base + "/sends?fileId=" + fileId, { token });
      expect(result.status).toBe(200);
      const page = await result.json() as { items: unknown[] };
      return page.items.map(item => ReportSendDto.parse(item)).find(item => item.id === id)!;
    },
    change,
    destinationId,
    close: async () => {
      if (previous === undefined) delete process.env.REPORT_SFTP_ALLOWED_HOSTS;
      else process.env.REPORT_SFTP_ALLOWED_HOSTS = previous;
      await remote.close();
      await f.cleanup();
    },
  };
}
it("requires both destination grants, validates paths and hosts, conceals credentials in responses and audit", async () => {
  const a = await setupDelivery();
  try {
    const { input } = a.remote;
    expect((await a.create(input, a.f.token)).status).toBe(403);
    await db.insert(rolePermissions).values({ roleId: a.f.roleId, permission: "report.destination_manage" });
    expect((await a.create(input, a.f.token)).status).toBe(403);
    expect((await a.create({ ...input, host: "example.invalid" })).status).toBe(400);
    expect((await a.create({ ...input, directory: "/reports/../other" })).status).toBe(400);
    const choices = await call("GET", a.f.base + "/destination-choices", { token: a.f.token });
    expect(await choices.json()).toMatchObject({ items: [{ id: a.destinationId, name: input.name }] });
    const stored = (await withSpace(a.scope, (tx) => tx.select().from(reportDestinations)))[0]!;
    expect(stored.username).toStartWith("v2:");
    expect(stored.secretEnc).toStartWith("v2:");
    expect(stored.secretEnc).not.toContain(input.password);
    const list = await call("GET", a.f.base + "/destinations", { token: a.superadmin });
    expect(await list.text()).not.toContain(input.password);
    const auditRows = await db.select().from(activity).where(eq(activity.targetId, a.destinationId));
    expect(JSON.stringify(auditRows)).not.toContain(input.password);
    const csv = await call("GET", "/v1/audit/activity?format=csv&action=report.destination_create", { token: a.superadmin });
    expect(csv.status).toBe(200);
    const exported = await csv.text();
    expect(exported).toContain("Report destination");
    expect(exported).not.toContain(input.password);
    expect((await a.send(undefined, a.f.admin)).status).toBe(404);
  } finally {
    await a.close();
  }
});
it("publishes once after exclusive temp close despite duplicate reservations and concurrent workers", async () => {
  const a = await setupDelivery();
  try {
    const key = crypto.randomUUID();
    const [x, y] = await Promise.all([a.send(key), a.send(key)]);
    expect(x.status).toBe(202);
    expect(y.status).toBe(202);
    const { id } = (await x.json()) as { id: string };
    expect(await y.json()).toMatchObject({ id });
    await Promise.all([a.run(id), a.run(id)]);
    const s = await a.row(id);
    expect(s).toMatchObject({ state: "sent", attempts: 1, phase: "ack" });
    expect(a.remote.state).toMatchObject({ uploads: 1, links: 1, linkedAfterClose: true });
    expect(
      createHash("sha256")
        .update(await a.remote.read(s.filename))
        .digest("hex")
    ).toBe(s.checksum);
  } finally {
    await a.close();
  }
});
for (const mode of ["collision", "identical", "identicalLostReply", "loseReply", "unsupported"] as const) {
  it("keeps publication evidence for " + mode, async () => {
    const a = await setupDelivery();
    try {
      a.remote.state.mode = mode;
      const id = await a.reserve();
      await a.run(id);
      await a.run(id);
      const s = await a.row(id);
      expect(s.state).toBe(mode === "loseReply" || mode === "identicalLostReply" ? "unknown" : "failed");
      expect(a.remote.state.uploads).toBe(1);
      if (mode === "collision") expect((await a.remote.read(s.filename)).toString()).toBe("foreign");
      if (mode === "identical" || mode === "identicalLostReply" || mode === "loseReply")
        expect(
          createHash("sha256")
            .update(await a.remote.read(s.filename))
            .digest("hex")
        ).toBe(s.checksum);
      if (mode === "loseReply" || mode === "identicalLostReply") {
        expect((await a.send()).status).toBe(409);
        const check = await call("POST", a.f.base + "/sends/" + id + "/check", { token: a.f.token });
        expect(check.status).toBe(202);
        await a.run(id, (await a.row(id)).checkId!);
        expect(await a.row(id)).toMatchObject({
          state: "unknown",
          detail: "Remote contents match. This attempt’s publication is unconfirmed.",
        });
        expect((await a.history(id)).attemptHistory).toMatchObject([{ ordinal: 1, outcome: "unknown" }]);
        expect(a.remote.state.links).toBe(1);
        expect(a.remote.state.uploads).toBe(1);
        expect((await a.send()).status).toBe(202);
      }
    } finally {
      await a.close();
    }
  });
}
it("checks the fingerprint, original endpoint, fresh file permissions and expiry before each delivery", async () => {
  const a = await setupDelivery();
  try {
    const first = await a.reserve();
    const input = { ...a.remote.input, fingerprint: "SHA256:" + "A".repeat(43) };
    expect((await a.change({ ...input, revision: 1 })).status).toBe(200);
    await a.run(first);
    expect((await a.row(first)).state).toBe("failed");
    expect(a.remote.state.connections).toBe(0);
    const wrongKey = await a.reserve();
    await a.run(wrongKey);
    expect((await a.row(wrongKey)).state).toBe("failed");
    expect(a.remote.state.uploads).toBe(0);
    const revoked = await a.reserve();
    await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, a.f.roleId), eq(rolePermissions.permission, "report.download")));
    await a.run(revoked);
    expect((await a.row(revoked)).state).toBe("failed");
    expect((await a.send()).status).toBe(403);
    await db.insert(rolePermissions).values({ roleId: a.f.roleId, permission: "report.download" });
    const expired = await a.reserve();
    await withSpace(a.scope, (tx) =>
      tx
        .update(reportFiles)
        .set({ expiresAt: new Date(0) })
        .where(eq(reportFiles.id, a.fileId))
    );
    await a.run(expired);
    expect((await a.row(expired)).state).toBe("failed");
    expect((await a.send()).status).toBe(404);
    expect(a.remote.state.uploads).toBe(0);
  } finally {
    await a.close();
  }
});
it("retries known pre-publication failures and fences stale jobs across the publication boundary", async () => {
  const a = await setupDelivery();
  try {
    a.remote.state.mode = "disconnect";
    const id = await a.reserve();
    await a.run(id);
    expect(await a.row(id)).toMatchObject({ state: "queued", attempts: 1 });
    await a.run(id);
    expect((await a.row(id)).attempts).toBe(1);
    expect(a.remote.state.uploads).toBe(0);
    a.remote.state.mode = "normal";
    await withSpace(a.scope, (tx) =>
      tx
        .update(reportSends)
        .set({ dueAt: new Date(0) })
        .where(eq(reportSends.id, id))
    );
    await a.run(id);
    expect(await a.row(id)).toMatchObject({ state: "sent", attempts: 2 });
    const stale = await a.reserve();
    await withSpace(a.scope, async (tx) => {
      await tx
        .update(reportSends)
        .set({ state: "sending", phase: "publish", attempts: 1, attempt: Bun.randomUUIDv7(), leaseUntil: new Date(0) })
        .where(eq(reportSends.id, stale));
      await recoverDeliveries(tx, a.f.spaceId, new Date());
    });
    await a.run(stale);
    expect((await a.row(stale)).state).toBe("unknown");
    expect(a.remote.state.links).toBe(1);
  } finally {
    await a.close();
  }
});

it("isolates send and destination rows under forced RLS and hides another sender’s history", async () => {
  const a = await setupDelivery();
  try {
    const id = await a.reserve();
    await a.run(id);
    const own = await a.history(id);
    expect(own.attemptHistory).toMatchObject([{ ordinal: 1, outcome: "sent" }]);
    expect((await a.history(id, a.superadmin)).attemptHistory).toEqual(own.attemptHistory);
    const list = await call("GET", a.f.base + "/sends", { token: a.f.admin });
    expect(await list.json()).toMatchObject({ items: [], total: 0 });
    expect((await call("POST", a.f.base + "/sends/" + id + "/check", { token: a.f.admin })).status).toBe(404);
    await db.transaction(async (tx) => {
      await asAppRole(tx);
      for (const [spaceIds, total] of [
        [[a.f.spaceId], 1],
        [[Bun.randomUUIDv7()], 0],
        [[], 0],
      ] as const) {
        await withSpace(
          { spaceIds: [...spaceIds], userId: null },
          async (scoped) => {
            expect(await scoped.$count(reportSends)).toBe(total);
            expect(await scoped.$count(reportDestinations)).toBe(total);
          },
          tx
        );
      }
    });
  } finally {
    await a.close();
  }
});
it("stops a superseded live worker between acknowledged upload and publication", async () => {
  const a = await setupDelivery();
  let release = () => {};
  const resume = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reached = () => {};
  const closed = new Promise<void>((resolve) => {
    reached = resolve;
  });
  try {
    a.remote.state.beforeCloseReply = async () => {
      reached();
      await resume;
    };
    const id = await a.reserve(),
      running = a.run(id);
    await closed;
    await withSpace(a.scope, async (tx) => {
      await tx
        .update(reportSends)
        .set({ leaseUntil: new Date(0) })
        .where(eq(reportSends.id, id));
      await recoverDeliveries(tx, a.f.spaceId, new Date());
    });
    release();
    await running;
    expect(a.remote.state.links).toBe(0);
    expect((await a.row(id)).state).toBe("queued");
  } finally {
    release();
    await a.close();
  }
});
it("checks an acknowledged stale attempt by checksum without uploading again", async () => {
  const a = await setupDelivery();
  try {
    const id = await a.reserve();
    await a.run(id);
    await withSpace(a.scope, async (tx) => {
      await tx
        .update(reportSends)
        .set({ state: "sending", leaseUntil: new Date(0) })
        .where(eq(reportSends.id, id));
      await recoverDeliveries(tx, a.f.spaceId, new Date());
    });
    expect(await a.row(id)).toMatchObject({ phase: "ack", state: "unknown" });
    const check = await call("POST", a.f.base + "/sends/" + id + "/check", { token: a.f.token });
    expect(check.status).toBe(202);
    await a.run(id, (await a.row(id)).checkId!);
    expect((await a.row(id)).state).toBe("sent");
    expect(a.remote.state.uploads).toBe(1);
    expect(a.remote.state.links).toBe(1);
  } finally {
    await a.close();
  }
});

it("limits known-safe retries to 10, 30 and 90 seconds without exposing transport errors", async () => {
  const a = await setupDelivery();
  try {
    a.remote.state.mode = "disconnect";
    const id = await a.reserve();
    for (const delay of [10, 30, 90]) {
      const before = Date.now();
      await a.run(id);
      const s = await a.row(id);
      expect(s.state).toBe("queued");
      expect(s.dueAt!.getTime()).toBeGreaterThanOrEqual(before + delay * 1000);
      expect(s.dueAt!.getTime()).toBeLessThanOrEqual(Date.now() + delay * 1000);
      await withSpace(a.scope, (tx) =>
        tx
          .update(reportSends)
          .set({ dueAt: new Date(0) })
          .where(eq(reportSends.id, id))
      );
    }
    await a.run(id);
    await a.run(id);
    expect(await a.row(id)).toMatchObject({ state: "failed", attempts: 4 });
    expect(a.remote.state.uploads).toBe(0);
    expect(JSON.stringify(await a.row(id))).not.toContain(a.remote.input.password);
    const history = (await a.history(id)).attemptHistory;
    expect(history.map(attempt => [attempt.ordinal, attempt.outcome, attempt.retryAfterSeconds])).toEqual([
      [1, "retry_queued", 10], [2, "retry_queued", 30], [3, "retry_queued", 90], [4, "failed", null],
    ]);
    for (const [index, attempt] of history.entries()) {
      expect(Date.parse(attempt.startedAt!)).toBeLessThanOrEqual(Date.parse(attempt.finishedAt!));
      if (index) expect(Date.parse(history[index - 1]!.finishedAt!)).toBeLessThanOrEqual(Date.parse(attempt.startedAt!));
    }
  } finally {
    await a.close();
  }
});

it("recovers a final pg-boss job that died before it recorded an attempt", async () => {
  const a = await setupDelivery();
  try {
    const { boss, QUEUES } = await import("../../../../kernel/jobs");
    const queue = QUEUES.reportSend,
      producer = await boss();
    await producer.deleteQueuedJobs(queue);
    const id = await a.reserve();
    const [original] = await producer.findJobs(queue, { key: id });
    await producer.update(queue, undefined, { id: original!.id, retryLimit: 0 });
    const [claimed] = await producer.fetch(queue);
    expect(claimed!.id).toBe(original!.id);
    await producer.fail(queue, claimed!.id);
    expect(await producer.getJobById(queue, claimed!.id)).toMatchObject({ state: "failed" });
    expect((await a.row(id)).attempts).toBe(0);
    await withSpace(a.scope, (tx) => recoverDeliveries(tx, a.f.spaceId, new Date(Date.now() + 600_000)));
    const [next] = await producer.fetch(queue);
    expect(next).toBeDefined();
    expect(next!.id).not.toBe(original!.id);
    const { reportHandlers } = await import("../../worker");
    await reportHandlers(db)[queue](next!);
    await producer.complete(queue, next!.id);
    expect((await a.row(id)).state).toBe("sent");
    expect(a.remote.state.links).toBe(1);
  } finally {
    await a.close();
  }
});

it("serializes distinct confirmations and requires inspection after recipient collection", async () => {
  const a = await setupDelivery();
  try {
    const key = crypto.randomUUID(),
      other = crypto.randomUUID();
    const results = await Promise.all([a.send(key), a.send(other)]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 409]);
    const index = results[0]!.status === 202 ? 0 : 1;
    const { id } = (await results[index]!.json()) as { id: string };
    const replay = await a.send(index === 0 ? key : other);
    expect(await replay.json()).toMatchObject({ id });
    a.remote.state.mode = "loseReply";
    await a.run(id);
    const s = await a.row(id);
    expect(s.state).toBe("unknown");
    await unlink(join(a.remote.input.directory, s.filename));
    expect((await a.send()).status).toBe(409);
    await a.run(id);
    expect(a.remote.state.links).toBe(1);
    expect((await call("POST", a.f.base + "/sends/" + id + "/check", { token: a.f.token })).status).toBe(202);
    await a.run(id, (await a.row(id)).checkId!);
    expect(await a.row(id)).toMatchObject({ state: "unknown", detail: expect.stringContaining("missing") });
    expect((await a.send()).status).toBe(202);
    expect(a.remote.state.links).toBe(1);
  } finally {
    await a.close();
  }
});

it("retains the linked temporary file when storing the publication acknowledgement fails", async () => {
  const a = await setupDelivery();
  try {
    const id = await a.reserve();
    // Only the ACK transaction fails. The OpenSSH process still runs the actual filesystem link.
    await db.execute(sql`alter table report_sends add constraint fixture_refuse_ack check (phase <> 'ack') not valid`);
    try {
      await a.run(id);
    } finally {
      await db.execute(sql`alter table report_sends drop constraint fixture_refuse_ack`);
    }
    const s = await a.row(id);
    expect(s).toMatchObject({ state: "unknown", phase: "publish" });
    expect(await a.remote.read(".report-" + s.attempt + ".part")).toEqual(await a.remote.read(s.filename));
    await a.run(id);
    expect((await call("POST", a.f.base + "/sends/" + id + "/check", { token: a.f.token })).status).toBe(202);
    await a.run(id, (await a.row(id)).checkId!);
    expect((await a.row(id)).state).toBe("unknown");
    expect(a.remote.state.links).toBe(1);
    expect(a.remote.state.uploads).toBe(1);
  } finally {
    await a.close();
  }
});
it("rechecks revoked grants after uploading and before issuing a link", async () => {
  const a = await setupDelivery();
  try {
    const id = await a.reserve();
    a.remote.state.beforeCloseReply = async () => {
      expect((await a.send()).status).toBe(409);
      await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, a.f.roleId), eq(rolePermissions.permission, "report.deliver")));
    };
    await a.run(id);
    expect(await a.row(id)).toMatchObject({ state: "failed" });
    expect(a.remote.state.uploads).toBe(1);
    expect(a.remote.state.links).toBe(0);
  } finally {
    await a.close();
  }
});

it("binds a new confirmation to the current destination revision and replays the original admitted intent", async () => {
  const a = await setupDelivery();
  try {
    const key = crypto.randomUUID();
    const old = await a.send(key);
    expect(old.status).toBe(202);
    const { id } = (await old.json()) as { id: string };
    expect((await a.change({ ...a.remote.input, directory: "/changed", revision: 1 })).status).toBe(200);
    expect((await a.send(crypto.randomUUID(), a.f.token, 1)).status).toBe(409);
    const replay = await a.send(key, a.f.token, 1);
    expect(replay.status).toBe(202);
    expect(await replay.json()).toMatchObject({ id });
    expect(await a.row(id)).toMatchObject({ endpoint: { revision: 1, directory: a.remote.input.directory } });
    expect((await a.send(key, a.f.token, 2)).status).toBe(409);
    await a.run(id);
    expect((await a.row(id)).state).toBe("failed");
    expect(a.remote.state.connections).toBe(0);
    const fresh = await a.send();
    expect(fresh.status).toBe(202);
    const next = (await fresh.json()) as { id: string };
    expect(next.id).not.toBe(id);
    expect(await a.row(next.id)).toMatchObject({ endpoint: { revision: 2, directory: "/changed" } });
  } finally {
    await a.close();
  }
});

it("retries a stalled SFTP setup within its own deadline after SSH has authenticated", async () => {
  const a = await setupDelivery();
  const version = Promise.withResolvers<void>();
  let negotiated = 0;
  a.remote.state.beforeVersionReply = async () => {
    negotiated++;
    await version.promise;
  };
  try {
    const id = await a.reserve(),
      start = Date.now();
    await sendReport(db, { spaceId: a.f.spaceId, sendId: id, signal: AbortSignal.timeout(14_000) });
    expect(negotiated).toBe(1);
    expect(Date.now() - start).toBeGreaterThanOrEqual(9800);
    expect(Date.now() - start).toBeLessThan(13_500);
    expect(await a.row(id)).toMatchObject({ state: "queued", attempts: 1 });
    expect(a.remote.state.uploads).toBe(0);
  } finally {
    version.resolve();
    await a.close();
  }
}, 25_000);

it("keeps credential-shaped subsystem errors out of worker logs, history and audit", async () => {
  const a = await setupDelivery();
  const marker = crypto.randomUUID();
  const transportError = new Error("SFTP password=" + marker);
  const setup = spyOn(Client.prototype, "sftp").mockImplementation(function (this: Client, cb) {
    cb(transportError, undefined!);
    return this;
  });
  const records: string[] = [];
  const sink = (log as unknown as { [pino.symbols.streamSym]: { write(line: string): boolean } })[pino.symbols.streamSym];
  const output = spyOn(sink, "write").mockImplementation((line) => {
    records.push(line);
    return true;
  });
  const level = log.level;
  try {
    log.level = "trace";
    log.info("observing delivery worker output");
    const id = await a.reserve();
    await a.run(id);
    expect(setup).toHaveBeenCalledTimes(1);
    const s = await a.row(id);
    expect(s.state).toBe("queued");
    const auditRows = await db.select().from(activity).where(eq(activity.targetId, id));
    expect(records.join("")).toContain("observing delivery worker output");
    const publicHistory = await a.history(id);
    expect(publicHistory.attemptHistory).toMatchObject([{ ordinal: 1, outcome: "retry_queued", retryAfterSeconds: 10 }]);
    expect(records.join("") + JSON.stringify([s, auditRows, publicHistory])).not.toContain(marker);
    const projected = JSON.stringify(publicHistory);
    for (const value of [s.attempt!, a.remote.input.password, a.remote.input.host, a.remote.input.directory, "attemptId", "endpoint", "after"]) expect(projected).not.toContain(value);
    await db.delete(activity).where(eq(activity.targetId, id));
    expect((await a.history(id)).attemptHistory).toEqual([
      { ordinal: 1, startedAt: null, finishedAt: null, outcome: "unavailable", retryAfterSeconds: null },
    ]);
  } finally {
    log.level = level;
    output.mockRestore();
    setup.mockRestore();
    await a.close();
  }
});

it("admits delivery without Chromium and checks remote evidence while local storage is disconnected", async () => {
  const a = await setupDelivery();
  try {
    a.f.workerHealth.generate = false;
    const key = crypto.randomUUID();
    const accepted = await a.send(key);
    expect(accepted.status).toBe(202);
    const { id } = await accepted.json() as { id: string };
    a.f.workerHealth.deliver = false;
    expect((await a.send(key)).status).toBe(202);
    a.remote.state.mode = "loseReply";
    await a.run(id);
    expect((await a.row(id)).state).toBe("unknown");
    process.env.REPORT_ROOT = a.f.root + "/absent";
    a.f.workerHealth.checkDelivery = false;
    const check = () => call("POST", a.f.base + "/sends/" + id + "/check", { token: a.f.token });
    expect((await check()).status).toBe(503);
    expect(await a.row(id)).toMatchObject({ state: "unknown", checkId: null, checkedAt: null });
    a.f.workerHealth.checkDelivery = true;
    expect((await check()).status).toBe(202);
    await a.run(id, (await a.row(id)).checkId!);
    expect((await a.row(id)).state).toBe("unknown");
    expect(a.remote.state.uploads).toBe(1);
  } finally { await a.close(); }
});


it("keeps the original unknown attempt after later checks and ignores unrelated audit targets and actions", async () => {
  const a = await setupDelivery();
  try {
    a.remote.state.mode = "loseReply";
    const id = await a.reserve();
    await a.run(id);
    const original = (await a.history(id)).attemptHistory;
    expect(original).toMatchObject([{ ordinal: 1, outcome: "unknown" }]);
    const check = await call("POST", a.f.base + "/sends/" + id + "/check", { token: a.f.token });
    expect(check.status).toBe(202);
    await a.run(id, (await a.row(id)).checkId!);
    expect((await a.history(id)).attemptHistory).toEqual(original);
    const row = await a.row(id);
    await db.insert(activity).values([
      { id: Bun.randomUUIDv7(), at: new Date(0), actorName: "Test", action: "report.send_result", targetType: "other", targetId: id, targetLabel: "Other", after: { state: "sending", attempt: 1 } },
      { id: Bun.randomUUIDv7(), at: new Date(1), actorName: "Test", action: "other", targetType: "report_send", targetId: id, targetLabel: "Other", after: { state: "sent", attempts: 1 } },
    ]);
    expect((await a.history(id)).attemptHistory).toEqual(original);
    // A later terminal audit result from a delivery check must not replace the upload result.
    await db.insert(activity).values({ id: Bun.randomUUIDv7(), actorId: row.actorId, actorName: row.actorName,
      action: "report.send_result", targetType: "report_send", targetId: id, targetLabel: "Report delivery", after: { state: "sent", attempts: 1 } });
    expect((await a.history(id)).attemptHistory).toEqual(original);
    await db.delete(activity).where(and(eq(activity.targetId, id), eq(activity.action, "report.send_result"), sql`${activity.after}->>'state' = 'unknown'`));
    expect((await a.history(id)).attemptHistory[0]!.outcome).toBe("unavailable");
    await db.delete(rolePermissions).where(and(eq(rolePermissions.roleId, a.f.roleId), eq(rolePermissions.permission, "report.download")));
    expect((await call("GET", a.f.base + "/sends", { token: a.f.token })).status).toBe(403);
  } finally { await a.close(); }
});
