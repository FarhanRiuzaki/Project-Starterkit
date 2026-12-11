import { ApiError } from "./api";

type SaveStatus<T> =
  | { kind: "saved" | "waiting" | "saving" }
  | { kind: "failed"; error: unknown }
  | { kind: "conflict"; error: ApiError; local: T };

export type DraftSaveState<T> = Readonly<SaveStatus<T> & { revision: number }>;

function saveBatch(): PromiseWithResolvers<void> {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/**
 * Create one saver per draft ID and dispose it when switching drafts. The caller pushes each edit immediately
 * and debounces the call to flush by 800 ms. A flush drains through edits made during its requests, and succeeds
 * only once all queued edits are acknowledged. Pass the supplied revision to a conditional server write.
 * On conflict the caller can copy `local` and create a fresh saver after reloading the draft.
 */
export function createDraftSaver<T>({ revision, save, onState }: {
  revision: number;
  save: (value: T, revision: number) => Promise<{ revision: number }>;
  onState: (state: DraftSaveState<T>) => void;
}) {
  let pending: { value: T } | undefined;
  let active: PromiseWithResolvers<void> | undefined;
  let disposed = false;
  let state: DraftSaveState<T> = { kind: "saved", revision };

  function announce(status: SaveStatus<T>) {
    state = { ...status, revision };
    onState(state);
  }

  async function drain() {
    while (pending) {
      announce({ kind: "saving" });
      if (disposed) return;
      const writing = pending;
      pending = undefined;

      try {
        const acknowledged = await save(writing.value, revision);
        if (disposed) return;
        revision = acknowledged.revision;
      } catch (error) {
        if (disposed) return;
        pending ??= writing;
        active = undefined;
        if (error instanceof ApiError && error.status === 409) {
          const local = pending.value;
          pending = undefined;
          announce({ kind: "conflict", error, local });
        } else {
          announce({ kind: "failed", error });
        }
        throw error;
      }

      if (pending) announce({ kind: "waiting" });
    }

    if (disposed) return;
    active = undefined;
    announce({ kind: "saved" });
  }

  const disposalError = () => new DOMException("Draft saver disposed", "AbortError");

  function flush(): Promise<void> {
    if (disposed) return Promise.reject(disposalError());
    if (state.kind === "failed" || state.kind === "conflict") return Promise.reject(state.error);
    if (active) return active.promise;
    if (!pending) return Promise.resolve();

    const batch = saveBatch();
    active = batch;
    void drain().then(batch.resolve, (error: unknown) => {
      if (active === batch) active = undefined;
      batch.reject(error);
    });
    return batch.promise;
  }

  onState(state);
  return {
    push(value: T) {
      if (disposed) return;
      if (state.kind === "conflict") {
        announce({ kind: "conflict", error: state.error, local: value });
        return;
      }
      pending = { value };
      if (state.kind === "saved") announce({ kind: "waiting" });
    },
    flush,
    retry() {
      if (disposed || state.kind !== "failed") return;
      announce({ kind: "waiting" });
      void flush().catch(() => {});
    },
    dispose() {
      disposed = true;
      pending = undefined;
      active?.reject(disposalError());
      active = undefined;
    },
  };
}
