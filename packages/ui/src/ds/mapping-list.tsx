"use client";

import { useMemo, type ReactNode } from "react";
import { deleteMapping, editableTarget, mappingCommands, type FieldMapProps, type TargetField } from "../lib/field-map";
import { Button } from "../ui/button";
import { Select } from "../ui/select";

export type MappingListProps = FieldMapProps & {
  renderSourceEditor?: (target: TargetField, connect: (sourceKey: string) => void) => ReactNode;
};

function focusTarget(control: Element) {
  control.closest("li")?.querySelector<HTMLButtonElement>("[data-mapping-target]")?.focus();
}

/** A keyboard and touch alternative to drawing connections. The caller owns mappings and selection. */
export function MappingList({ graph, selected, onSelect, onConnect, onRemove, readOnly, renderSourceEditor }: MappingListProps) {
  const commands = useMemo(() => mappingCommands({ graph, onConnect, onRemove, readOnly }), [graph, onConnect, onRemove, readOnly]);
  const fields = new Map(graph.sources.flatMap(table => table.fields.map(field => [field.key, field.label] as const)));
  return (
    <ul aria-label="Field mappings" className="grid min-w-0 gap-list" onKeyDown={event => deleteMapping(event, selected, commands, (target, path) => {
      const remove = target.closest<HTMLButtonElement>("[data-remove-mapping]");
      if (remove === target.ownerDocument.activeElement && remove?.dataset.removeMapping === path) focusTarget(remove);
    })}>
      {graph.targets.map(target => {
        const keys = [...commands.links.get(target.path) ?? []];
        function connect(key: string) {
          if (commands.connect(key, target.path)) onSelect(target.path);
        }
        return <li key={target.path} className="grid min-w-0 gap-2 rounded-md border border-line bg-card p-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" className="h-auto min-h-8 max-w-full py-1 text-left wrap-anywhere whitespace-normal" aria-label={`Select ${target.label}`} aria-pressed={selected === target.path} data-mapping-target=""
              onClick={() => onSelect(target.path)}>{target.label}</Button>
            <span className="text-caption text-fg-2">{target.type} · {target.state}{target.required && " · Required"}{selected === target.path && " · Selected"}</span>
          </div>
          {keys.length > 0 && <p className="break-words text-body-sm text-fg-2">Source · {keys.map(key => fields.get(key) ?? key).join(", ")}</p>}
          {target.example !== undefined && <p className="break-words text-body-sm text-fg-2">Example · {target.example}</p>}
          {!readOnly && editableTarget(target) && <div className="flex min-w-0 flex-wrap items-center gap-2">
            {renderSourceEditor ? renderSourceEditor(target, connect) :
              <Select aria-label={`Source for ${target.label}`} value={keys.length === 1 ? keys[0] : ""}
                onChange={event => connect(event.target.value)}>
                <option value="" disabled>Choose source</option>
                {graph.sources.map(table => <optgroup key={table.id} label={table.label}>
                  {table.fields.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
                </optgroup>)}
              </Select>}
            {commands.canRemove(target.path) && <Button type="button" variant="remove" aria-label={`Remove mapping for ${target.label}`} data-remove-mapping={target.path}
              onClick={event => {
                focusTarget(event.currentTarget);
                onSelect(target.path);
                commands.remove(target.path);
              }}>Remove</Button>}
          </div>}
        </li>;
      })}
      {!graph.targets.length && <li className="text-body-sm text-fg-3">No target fields.</li>}
    </ul>
  );
}
