import { and, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { InTx, Tx } from "../../kernel/db";
import { enqueue, QUEUES } from "../../kernel/jobs";
import { recordActivity } from "../audit";
import { withSpace } from "../spaces";
import { destinationCredentials } from "./destinations";
import { notifyDelivery } from "./notifications";
import { reportSends as sends } from "./schema";
import { sendInputs, sendTarget, type SendRow } from "./sends";
import { DeliveryRefused, matchingRemote, TransportUnavailable, upload, withSftp } from "./sftp";

const ATTEMPT_MS = 300_000;
const RETRIES = [10, 30, 90];
type Job = { spaceId: string; sendId: string; checkId?: string; signal?: AbortSignal };
class LostFence extends Error {}
const rowOf = (s: { spaceId: string; id: string }) => and(eq(sends.spaceId, s.spaceId), eq(sends.id, s.id));
const uncertain = "Publication could not be confirmed. Check delivery before sending again.";
async function finish(tx: InTx, s: SendRow, state: "sent" | "failed" | "unknown", detail: string | null, checkedAt = s.checkedAt) {
  await tx.update(sends).set({ state, detail, checkedAt, checkId: null, leaseUntil: null }).where(rowOf(s));
  await recordActivity(
    tx,
    { user: { id: s.actorId, name: s.actorName } },
    { action: "report.send_result", target: sendTarget(s.id), after: { state, attempts: s.attempts } }
  );
  await notifyDelivery(tx, s, state);
}
async function safeRetry(tx: InTx, s: SendRow) {
  const seconds = RETRIES[s.attempts - 1];
  if (!seconds) return finish(tx, s, "failed", "The destination remained unavailable after three retries.");
  const dueAt = new Date(Date.now() + seconds * 1000);
  await recordActivity(
    tx,
    { user: { id: s.actorId, name: s.actorName } },
    { action: "report.send_result", target: sendTarget(s.id), after: { state: "queued", attempt: s.attempts, retryAfterSeconds: seconds } }
  );
  await tx
    .update(sends)
    .set({ state: "queued", dueAt, leaseUntil: null, detail: "The destination was unavailable. A retry is queued." })
    .where(rowOf(s));
  await enqueue(QUEUES.reportSend, { spaceId: s.spaceId, sendId: s.id }, { key: s.id + ":retry:" + s.attempts, tx, startAfter: dueAt });
}
export async function sendReport(on: Tx, job: Job): Promise<void> {
  const scoped = <T>(fn: (tx: InTx) => Promise<T>) => withSpace({ spaceIds: [job.spaceId], userId: null }, fn, on);
  const where = rowOf({ spaceId: job.spaceId, id: job.sendId }),
    attempt = Bun.randomUUIDv7();
  const claim = await scoped(async (tx) => {
    const [s] = await tx.select().from(sends).where(where).for("update");
    if (!s) return;
    const checking = !!job.checkId;
    if (
      checking
        ? s.checkId !== job.checkId || s.state !== "unknown" || !!s.leaseUntil
        : s.state !== "queued" || (s.dueAt && s.dueAt.getTime() > Date.now())
    )
      return;
    const leaseUntil = new Date(Date.now() + ATTEMPT_MS + 10_000);
    const [next] = await tx
      .update(sends)
      .set(
        checking
          ? { leaseUntil }
          : { state: "sending", attempt, attempts: s.attempts + 1, phase: "upload", leaseUntil, dueAt: null, detail: null }
      )
      .where(where)
      .returning();
    if (!checking)
      await recordActivity(
        tx,
        { user: { id: s.actorId, name: s.actorName } },
        { action: "report.send_result", target: sendTarget(s.id), after: { state: "sending", attempt: next!.attempts, attemptId: attempt } }
      );
    return next!;
  });
  if (!claim) return;
  const locked = async (tx: InTx) => {
    const [s] = await tx.select().from(sends).where(where).for("update");
    if (!s || (job.checkId ? s.checkId !== job.checkId : s.attempt !== attempt || s.state !== "sending")) throw new LostFence();
    return s;
  };
  const timeout = AbortSignal.timeout(ATTEMPT_MS),
    signal = job.signal ? AbortSignal.any([timeout, job.signal]) : timeout;
  try {
    const { file, destination } = await scoped(async (tx) => sendInputs(tx, await locked(tx)));
    const credentials = destinationCredentials(destination);
    if (job.checkId) {
      const observed = await withSftp(claim.endpoint, credentials, signal, (sftp, connected) => matchingRemote(sftp, claim, connected));
      await scoped(async (tx) => {
        const s = await locked(tx);
        const sent = observed === "matching" && s.phase === "ack";
        await finish(
          tx,
          s,
          sent ? "sent" : "unknown",
          sent
            ? null
            : observed === "matching"
              ? "Remote contents match. This attempt’s publication is unconfirmed."
              : observed === "missing"
                ? "The remote file is missing. It may already have been collected."
                : "The remote file differs. Publication remains unconfirmed.",
          new Date()
        );
      });
    } else {
      await withSftp(claim.endpoint, credentials, signal, (sftp, connected) =>
        upload(
          sftp,
          claim,
          file,
          connected,
          async () => {
            await scoped(async (tx) => {
              const s = await locked(tx);
              await sendInputs(tx, s);
              signal.throwIfAborted();
              await tx.update(sends).set({ phase: "publish" }).where(where);
            });
          },
          async () => {
            await scoped(async (tx) => {
              await locked(tx);
              await tx.update(sends).set({ phase: "ack" }).where(where);
            });
          },
          on
        )
      );
      await scoped(async (tx) => finish(tx, await locked(tx), "sent", null));
    }
  } catch (error) {
    if (error instanceof LostFence) return;
    await scoped(async (tx) => {
      let s: SendRow;
      try {
        s = await locked(tx);
      } catch (fence) {
        if (fence instanceof LostFence) return;
        throw fence;
      }
      if (job.checkId)
        return finish(tx, s, "unknown", "The original destination or file could not be verified. Publication remains unconfirmed.");
      if (s.phase === "ack") return finish(tx, s, "sent", null);
      if (error instanceof DeliveryRefused) return finish(tx, s, "failed", error.message);
      if (s.phase === "publish") return finish(tx, s, "unknown", uncertain);
      if (
        error instanceof TransportUnavailable ||
        signal.aborted ||
        (error instanceof Error && error.message === "No response from server")
      )
        return safeRetry(tx, s);
      return finish(tx, s, "failed", "The file, access or destination could not be verified.");
    });
  }
}
/** Reap expired workers without reissuing an uncertain publication. A read-only check may be resumed. */
export async function recoverDeliveries(tx: InTx, spaceId: string, now: Date) {
  const stale = await tx
    .select()
    .from(sends)
    .where(
      and(
        eq(sends.spaceId, spaceId),
        or(
          and(lt(sends.leaseUntil, now), or(eq(sends.state, "sending"), isNotNull(sends.checkId))),
          and(
            isNull(sends.leaseUntil),
            or(eq(sends.state, "queued"), isNotNull(sends.checkId)),
            lt(sql`coalesce(${sends.dueAt},${sends.createdAt})`, new Date(now.getTime() - ATTEMPT_MS))
          )
        )
      )
    )
    .limit(100)
    .for("update", { skipLocked: true });
  for (const s of stale) {
    if (s.checkId) {
      const checkId = Bun.randomUUIDv7();
      await tx.update(sends).set({ checkId, leaseUntil: null, dueAt: new Date() }).where(rowOf(s));
      await enqueue(QUEUES.reportSend, { spaceId, sendId: s.id, checkId }, { key: checkId, tx });
    } else if (s.state === "queued") {
      // The last queue job can die before the durable claim. The state still proves publication never began.
      await tx.update(sends).set({ dueAt: new Date() }).where(rowOf(s));
      await enqueue(QUEUES.reportSend, { spaceId, sendId: s.id }, { key: s.id, tx });
    } else if (s.phase === "upload") await safeRetry(tx, s);
    else await finish(tx, s, "unknown", uncertain);
  }
}
