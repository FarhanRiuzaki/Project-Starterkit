const lastGroup = Symbol("last history group");

type Group = Readonly<{ key: string; at: number }>;
type Edit = Readonly<{ key?: string; at: number }>;

export type HistoryState<T> = Readonly<{
  past: readonly T[];
  now: T;
  future: readonly T[];
  [lastGroup]?: Group;
}>;

/** Keep immutable document snapshots. Adjacent edits with the same key group within groupMs of the last edit. */
export function history<T>({ limit, groupMs }: { limit: number; groupMs: number }) {
  return {
    start(value: T): HistoryState<T> {
      return { past: [], now: value, future: [] };
    },
    push(state: HistoryState<T>, value: T, { key, at }: Edit): HistoryState<T> {
      const previous = state[lastGroup];
      const group = key === undefined ? undefined : { key, at };
      const grouped = group && previous?.key === group.key && at >= previous.at && at - previous.at <= groupMs;
      const past = grouped
        ? state.past
        : [...state.past, state.now].slice(Math.max(0, state.past.length + 1 - limit));
      return { past, now: value, future: [], [lastGroup]: group };
    },
    undo(state: HistoryState<T>): HistoryState<T> {
      if (!state.past.length) return state;
      return {
        past: state.past.slice(0, -1),
        now: state.past[state.past.length - 1]!,
        future: [state.now, ...state.future],
      };
    },
    redo(state: HistoryState<T>): HistoryState<T> {
      if (!state.future.length) return state;
      return {
        past: [...state.past, state.now],
        now: state.future[0]!,
        future: state.future.slice(1),
      };
    },
  };
}
