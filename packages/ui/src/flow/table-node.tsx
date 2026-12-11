import { Handle, Position, type Node, type NodeProps, useUpdateNodeInternals } from "@xyflow/react";
import { useEffect } from "react";
import { cn } from "../lib/cn";

export type TableRow = {
  key: string; label: string; detail: string; selected: boolean; handle: boolean; example?: string;
};
export type Table = Node<{
  label: string; side: "source" | "target"; rows: TableRow[];
  activate: (key: string) => void; readOnly?: boolean;
}, "table">;

// The library puts ids in DOM selectors. Encode field keys, including punctuation in caller-owned paths.
export const flowId = (key: string) => encodeURIComponent(key).replaceAll("'", "%27");

export function TableNode({ id, data }: NodeProps<Table>) {
  const update = useUpdateNodeInternals();
  const handles = JSON.stringify(data.rows.map(row => row.handle ? row.key : null));
  useEffect(() => { update(id); }, [id, update, handles]);
  const source = data.side === "source";
  return <section aria-label={data.label} className="rounded-lg border border-line bg-card text-fg shadow-xs">
    <h3 className="map-table-heading cursor-grab rounded-t-lg border-b border-line bg-tray px-3 py-2 text-label font-semibold">{data.label}</h3>
    {data.rows.map(row => <div key={row.key} className="relative px-3">
      <button type="button" className={cn("nodrag nopan grid h-12 w-full min-w-0 content-center rounded-sm px-2 text-left hover:bg-inset focus-visible:outline-primary",
        row.selected && "bg-primary-soft text-primary-ink")} title={[row.label, row.detail, row.example].filter(Boolean).join(" · ")}
        disabled={source && data.readOnly} aria-label={`${source ? "Use" : "Select"} ${row.label}`} aria-pressed={row.selected}
        onClick={event => { if (event.detail < 2) data.activate(row.key); }}>
        <span className="truncate text-body-sm font-medium">{row.label}</span>
        <span className="truncate text-caption text-fg-2">{row.selected && "Selected · "}{row.detail}{row.example !== undefined && ` · ${row.example}`}</span>
      </button>
      {row.handle && <Handle type={data.side} position={source ? Position.Right : Position.Left} id={flowId(row.key)}
        isConnectable={!data.readOnly} isConnectableStart={source} isConnectableEnd={!source}
        role="button" tabIndex={-1} aria-disabled={data.readOnly}
        aria-label={`${source ? "Source" : "Target"} handle for ${row.label}`}
        onKeyDown={event => {
          if (data.readOnly || (event.key !== "Enter" && event.key !== " ")) return;
          event.preventDefault();
          event.currentTarget.click();
        }} />}
    </div>)}
  </section>;
}
