"use client";

import { useLayoutEffect, useRef, useState } from "react";

export type TableSelectionScope =
  | { kind: "page"; ids: readonly string[]; count: number }
  | { kind: "all"; filterKey: string; count: number };

/** Selection belongs to one account/space/filter scope and one result page. Never select retained rows. */
export function useTableSelection({ keys, scopeKey, pageKey, filterKey, pending, total }: {
  keys: readonly string[]; scopeKey: string; pageKey: string; filterKey: string; pending: boolean; total: number;
}) {
  const [picked, setPicked] = useState(() => ({ scopeKey, pageKey, filterKey, ids: [] as string[], all: false }));
  let current = picked;
  if (picked.scopeKey !== scopeKey || picked.pageKey !== pageKey || picked.filterKey !== filterKey) {
    current = { scopeKey, pageKey, filterKey, ids: [], all: false };
    setPicked(current);
  } else if (!pending && (picked.ids.some(id => !keys.includes(id)) || (picked.all && total === 0))) {
    current = { ...picked, ids: picked.ids.filter(id => keys.includes(id)), all: picked.all && total > 0 };
    setPicked(current);
  }
  const scope: TableSelectionScope = current.all
    ? { kind: "all", filterKey: current.filterKey, count: total }
    : { kind: "page", ids: current.ids, count: current.ids.length };
  // Confirmations may await a deferred chunk. Validate again after that await, against the latest committed view.
  const latest = useRef({ current, pending });
  useLayoutEffect(() => {
    latest.current = { current, pending };
    return () => { latest.current.pending = true; };
  });
  const allOn = keys.length > 0 && (current.all || keys.every(id => current.ids.includes(id)));
  return {
    scope, revision: current, pending, allOn,
    has: (id: string) => keys.includes(id) && (current.all || current.ids.includes(id)),
    isCurrent: (revision: object) => !latest.current.pending && latest.current.current === revision,
    toggle: (id: string) => {
      if (pending || !keys.includes(id)) return;
      const ids = current.all ? keys : current.ids;
      setPicked({ ...current, all: false, ids: ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id] });
    },
    togglePage: () => { if (!pending) setPicked({ ...current, all: false, ids: allOn ? [] : [...keys] }); },
    selectAll: () => { if (!pending && allOn) setPicked({ ...current, all: true }); },
    selectPage: () => { if (!pending) setPicked({ ...current, all: false, ids: [...keys] }); },
    clear: () => setPicked({ ...current, all: false, ids: [] }),
  };
}

export type TableSelection = ReturnType<typeof useTableSelection>;
