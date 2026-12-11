"use client";

import { useState } from "react";
import { history } from "@starterkit/shared/editor-history";
import { MappingList, Segmented } from "@starterkit/ui/ds";
import { FieldMap, type FieldMapProps, type MapEdge, type SourceTable, type TargetField } from "@starterkit/ui/flow";
import { Button } from "@starterkit/ui/ui/button";

const sources: SourceTable[] = [{ id: "staff", label: "Staff", fields: [
  { key: "staff.name", label: "Name", type: "text", example: "Alex" },
  { key: "staff.team", label: "Team", type: "text", example: "Operations" },
] }];
const targets: TargetField[] = [
  { path: "profile.name", label: "Display name", type: "text", required: true, state: "unmapped" },
  { path: "profile.team", label: "Department responsible for international purchase and sales orders", type: "text", required: false, state: "unmapped" },
  { path: "profile.created", label: "Created date", type: "date", required: true, state: "auto" },
];
const edits = history<MapEdge[]>({ limit: 100, groupMs: 1000 });

export function FieldMappingExample() {
  const [document, setDocument] = useState(() => edits.start([]));
  const [selected, onSelect] = useState<string | null>(null);
  const [mode, setMode] = useState<"list" | "canvas">("list");
  const props: FieldMapProps = {
    graph: { sources, edges: document.now, targets: targets.map(field => document.now.some(edge => edge.targetPath === field.path) ? { ...field, state: "mapped" } : field) },
    selected, onSelect,
    onConnect: (sourceKey, targetPath) => setDocument(previous => {
      const next = [...previous.now.filter(edge => edge.targetPath !== targetPath), { sourceKey, targetPath }];
      return edits.push(previous, next, { at: Date.now() });
    }),
    onRemove: path => setDocument(previous => edits.push(previous, previous.now.filter(edge => edge.targetPath !== path), { at: Date.now() })),
  };
  return <section aria-label="Field mapping example" className="grid min-w-0 gap-list">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Segmented label="Mapping view" value={mode} onChange={setMode} options={[{value:"list",label:"List"}, {value:"canvas",label:"Canvas"}]} />
      <Button type="button" variant="secondary" size="sm" disabled={!document.past.length} onClick={() => setDocument(edits.undo)}>Undo</Button>
    </div>
    {mode === "list" ? <MappingList {...props} /> : <FieldMap {...props} />}
  </section>;
}
