export type SourceField = { key: string; label: string; type: string; example?: string };
export type SourceTable = { id: string; label: string; fields: readonly SourceField[] };
export type TargetField = {
  path: string; label: string; type: string; required: boolean; leaf?: boolean;
  state: "unmapped" | "mapped" | "fixed" | "auto" | "invalid"; example?: string;
};
export type MapEdge = { sourceKey: string; targetPath: string };
export type FieldMapGraph = { sources: readonly SourceTable[]; targets: readonly TargetField[]; edges: readonly MapEdge[] };
export type FieldMapProps = {
  graph: FieldMapGraph; selected: string | null; onSelect: (path: string | null) => void;
  onConnect: (sourceKey: string, targetPath: string) => void; onRemove: (targetPath: string) => void; readOnly?: boolean;
};

export const editableTarget = (target: TargetField) => target.leaf !== false && target.state !== "fixed" && target.state !== "auto";

export function mappingCommands({ graph, onConnect, onRemove, readOnly }: Pick<FieldMapProps, "graph" | "onConnect" | "onRemove" | "readOnly">) {
  const targets = new Map(graph.targets.map(target => [target.path, target]));
  const keys = new Set(graph.sources.flatMap(table => table.fields.map(field => field.key)));
  const links = new Map<string, Set<string>>();
  for (const { sourceKey, targetPath } of graph.edges) {
    const sources = links.get(targetPath) ?? new Set<string>();
    sources.add(sourceKey);
    links.set(targetPath, sources);
  }
  const canConnect = (sourceKey: string, path: string) => {
    const target = targets.get(path);
    return !readOnly && keys.has(sourceKey) && !!target && editableTarget(target) && !links.get(path)?.has(sourceKey);
  };
  const canRemove = (path: string) => {
    const target = targets.get(path);
    return !readOnly && !!target && editableTarget(target) && (links.has(path) || target.state === "mapped" || target.state === "invalid");
  };
  // Two activations can land before the controlled graph is redrawn. Release the guard
  // after this event turn so a caller that declines a change can still accept a later attempt.
  const sending = new Set<string>();
  return {
    canConnect, canRemove, links,
    connect(sourceKey: string, path: string) {
      const pair = JSON.stringify([sourceKey, path]);
      if (!canConnect(sourceKey, path) || sending.has(pair)) return false;
      sending.add(pair);
      queueMicrotask(() => sending.delete(pair));
      onConnect(sourceKey, path);
      return true;
    },
    remove(path: string) { if (canRemove(path)) onRemove(path); },
  };
}

/** Delete belongs to the map only while focus is inside it and outside a text editor. */
export function deleteMapping(event: { key: string; repeat: boolean; defaultPrevented: boolean; currentTarget: Element; target: EventTarget; preventDefault(): void },
  selected: string | null, commands: ReturnType<typeof mappingCommands>, beforeRemove?: (target: Element, path: string) => void) {
  if (event.key !== "Delete" || event.repeat || event.defaultPrevented || selected === null || !commands.canRemove(selected)) return;
  if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
  if (event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
  event.preventDefault();
  beforeRemove?.(event.target, selected);
  commands.remove(selected);
}
