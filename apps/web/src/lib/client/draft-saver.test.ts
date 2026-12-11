import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { createDraftSaver, type DraftSaveState } from "./draft-saver";

function controlledSaves<T>() {
  const states: DraftSaveState<T>[] = [];
  const sent: { value: T; revision: number; result: PromiseWithResolvers<{ revision: number }> }[] = [];
  const saver = createDraftSaver<T>({
    revision: 4,
    save: (value, revision) => {
      const result = Promise.withResolvers<{ revision: number }>();
      sent.push({ value, revision, result });
      return result.promise;
    },
    onState: (state) => states.push(state),
  });

  return { saver, states, sent };
}

afterEach(() => vi.useRealTimers());

describe("draft saver", () => {
  it("flushes in browsers without Promise.withResolvers", async () => {
    const withResolvers = vi.spyOn(Promise, "withResolvers").mockImplementation(() => {
      throw new TypeError("Promise.withResolvers is unavailable");
    });
    try {
      let acknowledged: number | undefined;
      const saver = createDraftSaver<string>({
        revision: 4,
        save: async () => ({ revision: 5 }),
        onState: (state) => {
          if (state.kind === "saved") acknowledged = state.revision;
        },
      });

      saver.push("document");
      await saver.flush();
      expect(acknowledged).toBe(5);
    } finally {
      withResolvers.mockRestore();
    }
  });

  it("coalesces new edits while a save is in flight and flushes through the latest revision", async () => {
    vi.useFakeTimers();
    const { saver, states, sent } = controlledSaves<string>();
    let scheduledFlush: Promise<void> | undefined;

    saver.push("a");
    setTimeout(() => { scheduledFlush = saver.flush(); }, 800);
    await vi.advanceTimersByTimeAsync(799);
    expect(states.at(-1)?.kind).toBe("waiting");
    expect(sent).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    saver.push("b");
    saver.push("c");
    const flush = saver.flush();
    let flushed = false;
    void flush.then(() => { flushed = true; });
    expect(sent.map(({ value }) => value)).toEqual(["a"]);

    const beforeAcknowledgment = states.length;
    sent[0]!.result.resolve({ revision: 9 });
    await vi.advanceTimersByTimeAsync(0);

    expect(states[beforeAcknowledgment]?.kind).toBe("waiting");
    expect(states.slice(beforeAcknowledgment).some(({ kind }) => kind === "saved")).toBe(false);
    expect(sent.map(({ value, revision }) => [value, revision])).toEqual([["a", 4], ["c", 9]]);
    expect(flushed).toBe(false);

    sent[1]!.result.resolve({ revision: 12 });
    await Promise.all([flush, scheduledFlush]);
    expect(states.at(-1)).toEqual({ kind: "saved", revision: 12 });
  });

  it("rejects a failed flush and retries the retained edit at the last acknowledged revision", async () => {
    const { saver, states, sent } = controlledSaves<string>();
    const error = new TypeError("Connection closed");
    saver.push("local");
    const flush = saver.flush();
    const rejected = expect(flush).rejects.toBe(error);
    sent[0]!.result.reject(error);
    await rejected;

    expect(states.at(-1)).toMatchObject({ kind: "failed", error });
    await expect(saver.flush()).rejects.toBe(error);
    expect(sent).toHaveLength(1);

    saver.retry();
    const retried = saver.flush();
    expect(sent.map(({ value, revision }) => [value, revision])).toEqual([["local", 4], ["local", 4]]);
    sent[1]!.result.resolve({ revision: 5 });
    await retried;
    expect(states.at(-1)).toEqual({ kind: "saved", revision: 5 });
  });

  it("retains the latest local document for conflict recovery and stops all writes", async () => {
    const { saver, states, sent } = controlledSaves<{ text: string }>();
    const error = new ApiError(409, "stale_revision", "Draft changed");
    saver.push({ text: "sent" });
    const flush = saver.flush();
    const rejected = expect(flush).rejects.toBe(error);

    const latestLocal = { text: "queued" };
    saver.push(latestLocal);
    sent[0]!.result.reject(error);
    await rejected;

    const conflict = states.at(-1);
    expect(conflict?.kind).toBe("conflict");
    if (conflict?.kind !== "conflict") throw new Error("Expected a conflict");
    expect(conflict.local).toEqual(latestLocal);

    saver.push({ text: "still editing" });
    saver.retry();
    await expect(saver.flush()).rejects.toBe(error);
    expect(sent).toHaveLength(1);
    expect(states.at(-1)).toMatchObject({ kind: "conflict", local: { text: "still editing" } });
  });

  it("drops a disposed draft's queued writes and isolates callbacks from a new draft", async () => {
    vi.useFakeTimers();
    const states: DraftSaveState<string>[] = [];
    const onState = (state: DraftSaveState<string>) => states.push(state);
    const oldResult = Promise.withResolvers<{ revision: number }>();
    const oldSent: string[] = [];
    const oldDraft = createDraftSaver<string>({
      revision: 4,
      save: (value) => {
        oldSent.push(value);
        return oldResult.promise;
      },
      onState,
    });
    oldDraft.push("old save");
    const oldFlush = oldDraft.flush();
    const rejected = expect(oldFlush).rejects.toMatchObject({ name: "AbortError" });
    oldDraft.push("old queue");
    oldDraft.dispose();
    await rejected;

    const newDraft = createDraftSaver<string>({ revision: 20, save: async () => ({ revision: 21 }), onState });
    newDraft.push("new save");
    await newDraft.flush();

    const stateCount = states.length;
    oldResult.resolve({ revision: 5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(oldSent).toEqual(["old save"]);
    expect(states).toHaveLength(stateCount);
    expect(states.at(-1)).toEqual({ kind: "saved", revision: 21 });
  });
});
