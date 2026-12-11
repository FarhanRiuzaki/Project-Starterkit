import type { Edge } from "@xyflow/react";
import { editableTarget, type FieldMapGraph } from "../lib/field-map";
import { flowId } from "./table-node";

export function mapEdges(graph: FieldMapGraph, selected: string | null): Edge[] {
  const sources = new Map(graph.sources.flatMap(table => table.fields.map(field => [field.key, table.id] as const)));
  const targets = new Map(graph.targets.map(field => [field.path, field]));
  return graph.edges.flatMap(({ sourceKey, targetPath }) => {
    const source = sources.get(sourceKey), target = targets.get(targetPath);
    if (source === undefined || !target || !editableTarget(target)) return [];
    return [{
      id: flowId(JSON.stringify([sourceKey, targetPath])), source: `source-${flowId(source)}`, sourceHandle: flowId(sourceKey),
      target: "targets", targetHandle: flowId(targetPath), data: { targetPath }, selected: selected === targetPath,
      ariaLabel: `Mapping from ${sourceKey} to ${target.label}`, deletable: false, reconnectable: false,
    }];
  });
}
