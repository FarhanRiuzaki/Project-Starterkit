"use client";

import { Background, ReactFlow, ReactFlowProvider, type Connection, type Edge, type XYPosition } from "@xyflow/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { deleteMapping, editableTarget, mappingCommands, type FieldMapProps } from "../lib/field-map";
import { CanvasControls, initialViewport, maximumZoom, useMinimumZoom } from "./flow-parts";
import { mapEdges } from "./map-edge";
import { flowId, TableNode, type Table, type TableRow } from "./table-node";
import "@xyflow/react/base.css";
import "./flow.css";

const nodeTypes = { table: TableNode };
const defaultTableWidth = 224;

function Canvas({ graph, selected, onSelect, onConnect, onRemove, readOnly }: FieldMapProps) {
  const instanceId = useId();
  const minZoom = useMinimumZoom();
  const frame = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const node = frame.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setAvailable(entry.contentRect.width); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // A fine-pointer editor can sit in a narrow desktop split pane. Fit the original
  // node boxes without shrinking labels or pointer targets. Touch keeps its pannable layout.
  const room = available - initialViewport.x * 2;
  const fit = minZoom < 1 && room > 0;
  const gap = fit ? Math.max(32, Math.min(84, room - 2 * defaultTableWidth)) : 84;
  const tableWidth = fit ? Math.max(96, Math.min(defaultTableWidth, (room - gap) / 2)) : defaultTableWidth;
  const [moved, setMoved] = useState(() => new Map<string, XYPosition>());
  const [sourceKey, setSourceKey] = useState<string | null>(null);
  const commands = useMemo(() => mappingCommands({ graph, onConnect, onRemove, readOnly }), [graph, onConnect, onRemove, readOnly]);
  const edges = useMemo(() => mapEdges(graph, selected), [graph, selected]);
  const active = readOnly ? undefined : graph.sources.flatMap(table => table.fields).find(field => field.key === sourceKey);
  function selectTarget(path: string) {
    onSelect(path);
    if (active && commands.connect(active.key, path)) {
      setSourceKey(null);
    }
  }
  function table(id: string, position: XYPosition, data: Table["data"]): Table {
    return { id, type: "table", data, position: moved.get(id) ?? position, width: tableWidth, dragHandle: ".map-table-heading", deletable: false };
  }
  let y = 0;
  const nodes: Table[] = [];
  for (const source of graph.sources) {
    const rows: TableRow[] = source.fields.map(field => ({ key: field.key, label: field.label, example: field.example, detail: field.type, handle: true, selected: active?.key === field.key }));
    nodes.push(table(`source-${flowId(source.id)}`, { x: 0, y }, { label: source.label, side: "source", rows, readOnly,
      activate: key => setSourceKey(previous => previous === key ? null : key) }));
    y += 68 + 48 * rows.length;
  }
  nodes.push(table("targets", { x: tableWidth + gap, y: 0 }, {
    side: "target", label: "Target fields", readOnly, activate: selectTarget,
    rows: graph.targets.map(field => ({
      key: field.path, label: field.label, example: field.example, detail: [field.state, field.type, field.required && "Required"].filter(Boolean).join(" · "),
      selected: selected === field.path, handle: editableTarget(field),
    })),
  }));

  function valid(connection: Connection | Edge) {
    if (!connection.sourceHandle || !connection.targetHandle || connection.target !== "targets") return false;
    return commands.canConnect(decodeURIComponent(connection.sourceHandle), decodeURIComponent(connection.targetHandle));
  }
  return <section aria-label="Field mapping canvas" className="grid min-w-0 gap-2" onKeyDown={event => deleteMapping(event, selected, commands)}>
    <CanvasControls minZoom={minZoom} onReset={() => setMoved(new Map())} />
    {!readOnly && <p role="status" className="text-body-sm text-fg-2">{active ? `Choose a target for ${active.label}.` : "Choose a source, then a target, or drag between their handles."}</p>}
    <div ref={frame} className="field-map h-96 min-w-0 overflow-hidden rounded-lg border border-line bg-inset">
      <ReactFlow<Table> id={instanceId} nodes={nodes} edges={edges} nodeTypes={nodeTypes} defaultViewport={initialViewport} minZoom={minZoom} maxZoom={maximumZoom}
        onNodesChange={changes => {
          const positions = changes.getByType("position");
          if (positions.length) setMoved(previous => {
            const next = new Map(previous);
            for (const change of positions) if (change.position) next.set(change.id, change.position);
            return next;
          });
        }}
        isValidConnection={valid} onConnect={connection => {
          if (!valid(connection)) return;
          const path = decodeURIComponent(connection.targetHandle!);
          commands.connect(decodeURIComponent(connection.sourceHandle!), path);
          onSelect(path);
          setSourceKey(null);
        }}
        onEdgeClick={(_, edge) => { if (typeof edge.data?.targetPath === "string") onSelect(edge.data.targetPath); }}
        onPaneClick={() => { setSourceKey(null); onSelect(null); }}
        nodesConnectable={!readOnly} nodesFocusable={false} edgesFocusable={false} elementsSelectable={false}
        deleteKeyCode={null} zoomOnDoubleClick={false} zoomOnScroll={false} proOptions={{ hideAttribution: true }}>
        <Background />
      </ReactFlow>
    </div>
  </section>;
}

export default function FieldMapCanvas(props: FieldMapProps) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
}
