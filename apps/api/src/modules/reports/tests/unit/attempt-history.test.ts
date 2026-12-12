import { expect, it } from "bun:test";
import { projectAttempts } from "../../attempt-events";

const at = (second: number) => new Date(1_700_000_000_000 + second * 1000);
const event = (second: number, after: unknown, action = "report.send_result") => ({ at: at(second), after, action });
it("pairs four starts with recorded retry decisions and the first terminal result", () => {
  const events = [10, 30, 90].flatMap((retryAfterSeconds, index) => [
    event(index * 2, { state: "sending", attempt: index + 1, attemptId: "private-fence" }),
    event(index * 2 + 1, { state: "queued", attempt: index + 1, retryAfterSeconds }),
  ]);
  events.push(event(6, { state: "sending", attempt: 4 }), event(7, { state: "unknown", attempts: 4 }),
    event(8, {}, "report.check_delivery"), event(9, { state: "sent", attempts: 4 }));
  const history = projectAttempts(4, "sent", events);
  expect(history.map(a => [a.ordinal, a.outcome, a.retryAfterSeconds])).toEqual([
    [1, "retry_queued", 10], [2, "retry_queued", 30], [3, "retry_queued", 90], [4, "unknown", null],
  ]);
  expect(history[3]).toMatchObject({ startedAt: at(6).toISOString(), finishedAt: at(7).toISOString() });
  expect(JSON.stringify(history)).not.toContain("private-fence");
});
it("reports absent and malformed evidence as unavailable without inventing times or later outcomes", () => {
  expect(projectAttempts(1, "sent", [event(2, { state: "sent", attempts: 1 })])).toEqual([
    { ordinal: 1, startedAt: null, finishedAt: null, outcome: "unavailable", retryAfterSeconds: null },
  ]);
  for (const after of [{ state: "queued", attempt: 1, retryAfterSeconds: 90 }, { state: "sent", attempts: "1" }, { state: "sent", attempts: 5 }]) {
    expect(projectAttempts(1, "queued", [event(0, { state: "sending", attempt: 1 }), event(1, after)])[0]!.outcome).toBe("unavailable");
  }
  expect(projectAttempts(1, "sent", [event(0, { state: "sending", attempt: 1 }), event(1, {}, "report.check_delivery"), event(2, { state: "sent", attempts: 1 })])[0]!.outcome).toBe("unavailable");
  expect(projectAttempts(1, "sent", [{ at: new Date(NaN), after: { state: "sending", attempt: 1 }, action: "report.send_result" }])[0]!.startedAt).toBeNull();
  expect(projectAttempts(1, "sent", [event(0, { state: "sending", attempt: 1 }, "unrelated"), event(1, { state: "sent", attempts: 1 })])[0]!.outcome).toBe("unavailable");
});
it("shows a recorded live start and caps the projection at four attempts", () => {
  expect(projectAttempts(1, "sending", [event(0, { state: "sending", attempt: 1 })])[0]!.outcome).toBe("sending");
  expect(projectAttempts(100, "failed", [])).toHaveLength(4);
  expect(projectAttempts(0, "queued", [])).toEqual([]);
});
