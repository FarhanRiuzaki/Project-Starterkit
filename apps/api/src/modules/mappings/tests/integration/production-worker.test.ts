import { expect, it } from "bun:test";
import { eq } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../../../../test/helpers/app";
import { db } from "../../../../kernel/db";
import { connectorCalls } from "../../../integrations";
import { mappingExecutions } from "../../schema";
import { fixture } from "./fixture";

it("standalone production worker with only Compose settings records denied loopback as failed/not_sent without network", async () => {
  const f = await fixture(),
    root = await mkdtemp(join(tmpdir(), "mapping-worker-"));
  const probe = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response(),
  });
  const port = probe.port!;
  await probe.stop(true);
  // Exact worker application allow-list + image NODE_ENV. No inherited API/mail/auth/migration keys or dotenv.
  const env = {
    NODE_ENV: "production",
    DATABASE_URL: process.env.DATABASE_URL!,
    DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY!,
    REPORT_ROOT: root,
    REPORT_SFTP_ALLOWED_HOSTS: "",
    REPORT_CHROMIUM_PATH: "",
    API_HOST: "127.0.0.1",
    WORKER_HEALTH_PORT: String(port),
    INTEGRATION_PRIVATE_CIDRS: "",
  };
  const worker = Bun.spawn(
    [process.execPath, "--no-env-file", "src/worker.ts"],
    { env, stdout: "pipe", stderr: "pipe" },
  );
  const stdout = new Response(worker.stdout).text(),
    stderr = new Response(worker.stderr).text();
  try {
    const { path } = await f.publish();
    const queued = await call("POST", path + "/test", {
      token: f.token,
      body: { subjectId: f.subjectId, idempotencyKey: "minimal-production" },
    });
    expect(queued.status).toBe(202);
    const { id } = (await queued.json()) as { id: string };
    let row;
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      [row] = await db
        .select()
        .from(mappingExecutions)
        .where(eq(mappingExecutions.id, id));
      if (row?.status !== "queued" && row?.status !== "running") break;
      if (worker.exitCode !== null)
        throw Error("Worker exited: " + (await stderr));
      await Bun.sleep(100);
    }
    expect(row?.status).toBe("failed");
    const evidence = await db
      .select()
      .from(connectorCalls)
      .where(eq(connectorCalls.executionId, id));
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      outcome: "not_sent",
      operationKey: "send",
    });
    expect(evidence[0]!.message).toContain("private or internal network");
    expect([f.provider.tokens, f.provider.calls.length]).toEqual([0, 0]);
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).ok).toBe(true);
  } finally {
    worker.kill("SIGTERM");
    await worker.exited;
    const output = (await stdout) + (await stderr);
    expect(output).not.toContain("Invalid API configuration");
    f.provider.stop();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
