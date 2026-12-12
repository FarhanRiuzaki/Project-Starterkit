"use client";

import { createContext, useContext, useId, useState } from "react";
import type { MappingSourceDto, MappingSpec, MappingTarget, Transform, ValueSource } from "@starterkit/shared/contracts/mappings";
import { APP_TIME_ZONE } from "@starterkit/ui/lib/format";
import { DATE_PATTERNS } from "@starterkit/ui/lib/column-format";
import { Button } from "@starterkit/ui/ui/button";
import { Input } from "@starterkit/ui/ui/input";
import { ActionMenu, Field, Notice } from "@starterkit/ui/ds";
import { Choice, TextField } from "@/components/editor-fields";
import { assignment, fieldRef, setValue } from "./mapping-model";

type Atom = Extract<ValueSource, { kind: "constant" }>["value"];
type FieldRef = ReturnType<typeof fieldRef>;
const opts = (values: readonly string[]) => values.map((s) => [s, s] as const);
type ScalarPath = readonly (string | number)[];
export const NumericDraftContext = createContext<{
  invalid: ReadonlyMap<string, string>;
  update: (key: string, raw: string | null) => void;
} | null>(null);

function NumericValue({
  path,
  label,
  value,
  change,
}: {
  path: ScalarPath;
  label: string;
  value: number;
  change: (n: number) => void;
}) {
  const id = useId(),
    [editing, setEditing] = useState<string | null>(null);
  const drafts = useContext(NumericDraftContext)!,
    key = JSON.stringify(path);
  const raw = drafts.invalid.get(key) ?? editing ?? String(value),
    valid = !!raw.trim() && Number.isFinite(Number(raw));
  return (
    <Field id={id} label={label} error={!valid ? "Enter a finite number." : undefined}>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        value={raw}
        onChange={(e) => {
          const v = e.target.value;
          if (v.trim() && Number.isFinite(Number(v))) {
            drafts.update(key, null);
            setEditing(v);
            change(Number(v));
          } else {
            setEditing(null);
            drafts.update(key, v);
          }
        }}
        onBlur={() => {
          if (valid) setEditing(null);
        }}
      />
    </Field>
  );
}
function AtomEditor({ path, label, value, change }: { path: ScalarPath; label: string; value: Atom; change: (v: Atom) => void }) {
  const kind = value === null ? "null" : typeof value;
  return (
    <div className="grid min-w-0 gap-2">
      <Choice
        label={`${label} type`}
        value={kind}
        options={opts(["string", "number", "boolean", "null"])}
        onChange={(k) => change(k === "number" ? 0 : k === "boolean" ? false : k === "null" ? null : "")}
      />
      {typeof value === "boolean" ? (
        <Choice label={label} value={String(value)} options={opts(["true", "false"])} onChange={(v) => change(v === "true")} />
      ) : typeof value === "number" ? (
        <NumericValue path={path} label={label} value={value} change={change} />
      ) : (
        typeof value === "string" && <TextField label={label} value={value} onChange={change} />
      )}
    </div>
  );
}
const transformOptions: Record<Transform["kind"], string> = {
  trim: "Trim whitespace",
  upper: "Uppercase",
  lower: "Lowercase",
  abs: "Absolute value",
  default: "Default value",
  pad: "Pad",
  truncate: "Truncate",
  date: "Format date",
  moneyMajor: "Major currency units",
  moneyMinor: "Minor currency units",
};
function makeTransform(kind: Transform["kind"]): Transform {
  switch (kind) {
    case "default":
      return { kind, value: "" };
    case "pad":
      return { kind, width: 8, side: "left", fill: "0" };
    case "truncate":
      return { kind, width: 8, side: "right" };
    case "date":
      return { kind, pattern: "yyyy-MM-dd", timeZone: APP_TIME_ZONE };
    case "moneyMajor":
      return { kind, decimals: 2 };
    default:
      return { kind };
  }
}
function TransformArgs({ path, item, change }: { path: ScalarPath; item: Transform; change: (t: Transform) => void }) {
  switch (item.kind) {
    case "default":
      return <AtomEditor path={path} label="Default" value={item.value} change={(value) => change({ ...item, value })} />;
    case "pad":
    case "truncate":
      return (
        <>
          <Choice
            label="Side"
            value={item.side}
            options={opts(["left", "right"])}
            onChange={(side) => change({ ...item, side: side === "left" ? "left" : "right" })}
          />
          <TextField
            label="Width"
            value={String(item.width)}
            onChange={(v) => {
              const n = Number(v);
              if (Number.isInteger(n) && n > 0 && n <= 200) change({ ...item, width: n });
            }}
          />
          {item.kind === "pad" && (
            <TextField label="Fill character" value={item.fill} onChange={(fill) => change({ ...item, fill })} />
          )}
        </>
      );
    case "date":
      return (
        <>
          <Choice
            label="Date pattern"
            value={item.pattern}
            options={DATE_PATTERNS.map((p) => [p, p] as const)}
            onChange={(pattern) => change({ ...item, pattern })}
          />
          <TextField label="Time zone" value={item.timeZone} onChange={(timeZone) => change({ ...item, timeZone })} />
        </>
      );
    case "moneyMajor":
      return (
        <Choice
          label="Decimal places"
          value={String(item.decimals)}
          options={opts(["0", "1", "2", "3", "4"])}
          onChange={(v) => change({ ...item, decimals: Number(v) })}
        />
      );
    default:
      return null;
  }
}
function MoveButtons({
  index,
  item,
  size,
  move,
  remove,
}: {
  index: number;
  item: string;
  size: number;
  move: (to: number) => void;
  remove?: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={!index} onClick={() => move(index - 1)}>
        Move up
      </Button>
      <Button variant="secondary" disabled={index + 1 >= size} onClick={() => move(index + 1)}>
        Move down
      </Button>
      {remove && (
        <ActionMenu
          label={`Actions for ${item} ${index + 1}`}
          actions={[{ id: "remove", label: `Remove ${item}`, destructive: true, onSelect: remove }]}
        />
      )}
    </div>
  );
}
function moved<T>(items: T[], from: number, to: number) {
  const copy = items.slice();
  copy.splice(to, 0, copy.splice(from, 1)[0]!);
  return copy;
}
function FieldEditor({
  path,
  field,
  fields,
  change,
}: {
  path: ScalarPath;
  field: FieldRef;
  fields: MappingSourceDto["fields"];
  change: (v: FieldRef) => void;
}) {
  const [kind, choose] = useState<Transform["kind"]>("trim");
  const update = (transforms: Transform[]) => change({ ...field, transforms });
  return (
    <div className="grid min-w-0 gap-list">
      <Choice
        label="Source field"
        value={field.key}
        options={fields.map((f) => [f.key, f.label])}
        onChange={(key) => change({ ...field, key })}
      />
      {field.transforms.map((t, i) => (
        <fieldset className="grid min-w-0 gap-2" key={i}>
          <legend className="text-label">
            {i + 1}. {transformOptions[t.kind]}
          </legend>
          <TransformArgs
            path={[...path, "transforms", i]}
            item={t}
            change={(v) => update(field.transforms.map((x, n) => (n === i ? v : x)))}
          />
          <MoveButtons
            item="transform"
            index={i}
            size={field.transforms.length}
            move={(n) => update(moved(field.transforms, i, n))}
            remove={() => update(field.transforms.filter((_, n) => n !== i))}
          />
        </fieldset>
      ))}
      <Choice
        label="Transform"
        value={kind}
        options={Object.entries(transformOptions) as [Transform["kind"], string][]}
        onChange={choose}
      />
      <Button
        variant="create"
        disabled={field.transforms.length >= 20}
        onClick={() => update([...field.transforms, makeTransform(kind)])}
      >
        Add transform
      </Button>
    </div>
  );
}

export function SourceInspector({
  spec,
  target,
  fields,
  change,
}: {
  spec: MappingSpec;
  target: MappingTarget;
  fields: MappingSourceDto["fields"];
  change: (s: MappingSpec) => void;
}) {
  const value = assignment(spec, target.path),
    first = fields[0]?.key;
  if (target.mode !== "mapped") return <Notice>The connector supplies this {target.mode} field.</Notice>;
  const set = (v: ValueSource) => change(setValue(spec, target.path, v));
  const table = value?.kind === "lookup" ? spec.lookups.find((t) => t.name === value.table) : undefined;
  const updateRows = (rows: MappingSpec["lookups"][number]["rows"]) =>
    change({ ...spec, lookups: spec.lookups.map((t) => (t === table ? { ...t, rows } : t)) });
  const newTable = () => {
    let n = 1;
    while (spec.lookups.some((t) => t.name === `Lookup ${n}`)) n++;
    return { name: `Lookup ${n}`, rows: [] };
  };
  function mode(kind: string) {
    if (!first && kind !== "constant") return;
    if (kind === "lookup") {
      const chosen = spec.lookups[0] ?? newTable();
      change(
        setValue({ ...spec, lookups: spec.lookups.length ? spec.lookups : [chosen] }, target.path, {
          kind,
          table: chosen.name,
          key: fieldRef(first!),
        }),
      );
    } else if (kind === "field") set(fieldRef(first!));
    else if (kind === "template") set({ kind, tokens: [fieldRef(first!)] });
    else if (kind === "constant") set({ kind, value: "" });
  }
  return (
    <div className="grid min-w-0 gap-list">
      <Choice
        label="Value source"
        value={value?.kind ?? ""}
        options={[
          ["", "Choose a source"],
          ["field", "Field"],
          ["constant", "Constant"],
          ["template", "Template"],
          ["lookup", "Lookup"],
        ]}
        onChange={mode}
      />
      {value?.kind === "constant" && (
        <AtomEditor
          path={[target.path, "constant"]}
          label="Constant"
          value={value.value}
          change={(v) => set({ ...value, value: v })}
        />
      )}
      {value?.kind === "field" && <FieldEditor path={[target.path, "field"]} field={value} fields={fields} change={set} />}
      {value?.kind === "template" && (
        <>
          {value.tokens.map((token, i) => (
            <fieldset className="grid min-w-0 gap-2" key={i}>
              <legend className="text-label">Token {i + 1}</legend>
              {token.kind === "field" ? (
                <FieldEditor
                  path={[target.path, "tokens", i]}
                  fields={fields}
                  field={token}
                  change={(v) => set({ ...value, tokens: value.tokens.map((t, n) => (n === i ? v : t)) })}
                />
              ) : (
                <TextField
                  label="Literal text"
                  value={token.text}
                  onChange={(text) =>
                    set({ ...value, tokens: value.tokens.map((t, n) => (n === i ? { kind: "literal", text } : t)) })
                  }
                />
              )}
              <MoveButtons
                item="token"
                index={i}
                size={value.tokens.length}
                move={(n) => set({ ...value, tokens: moved(value.tokens, i, n) })}
                remove={
                  value.tokens.length > 1 ? () => set({ ...value, tokens: value.tokens.filter((_, n) => n !== i) }) : undefined
                }
              />
            </fieldset>
          ))}
          <Button variant="create" onClick={() => set({ ...value, tokens: [...value.tokens, { kind: "literal", text: " " }] })}>
            Add literal token
          </Button>
          <Button
            variant="create"
            disabled={!first}
            onClick={() => set({ ...value, tokens: [...value.tokens, fieldRef(first!)] })}
          >
            Add field token
          </Button>
        </>
      )}
      {value?.kind === "lookup" && (
        <>
          <Choice
            label="Lookup key source"
            value={value.key.kind}
            options={[
              ["field", "Field"],
              ["constant", "Constant"],
            ]}
            onChange={(k) => set({ ...value, key: k === "field" ? fieldRef(first!) : { kind: "constant", value: "" } })}
          />
          {value.key.kind === "field" ? (
            <FieldEditor
              path={[target.path, "lookupKey"]}
              field={value.key}
              fields={fields}
              change={(key) => set({ ...value, key })}
            />
          ) : (
            <AtomEditor
              path={[target.path, "lookupKey"]}
              label="Lookup key"
              value={value.key.value}
              change={(v) => set({ ...value, key: { kind: "constant", value: v } })}
            />
          )}
          <Choice
            label="Lookup table"
            value={value.table}
            options={spec.lookups.map((t) => [t.name, t.name])}
            onChange={(name) => set({ ...value, table: name })}
          />
          <Button
            variant="create"
            disabled={spec.lookups.length >= 20}
            onClick={() => {
              const t = newTable();
              change(setValue({ ...spec, lookups: [...spec.lookups, t] }, target.path, { ...value, table: t.name }));
            }}
          >
            New lookup table
          </Button>
          {table && (
            <>
              <TextField
                label="Table name"
                value={table.name}
                maxLength={128}
                onChange={(name) => {
                  if (!name.trim() || spec.lookups.some((t) => t !== table && t.name === name)) return;
                  change({
                    ...spec,
                    lookups: spec.lookups.map((t) => (t === table ? { ...t, name } : t)),
                    fields: Object.fromEntries(
                      Object.entries(spec.fields).map(([k, v]) => [
                        k,
                        v.kind === "lookup" && v.table === table.name ? { ...v, table: name } : v,
                      ]),
                    ),
                  });
                }}
              />
              {table.rows.map((r, i) => (
                <fieldset key={i} className="grid min-w-0 gap-2">
                  <legend className="text-label">Row {i + 1}</legend>
                  {(["key", "value"] as const).map((k) => (
                    <AtomEditor
                      key={k}
                      path={["table", table.name, i, k]}
                      label={k === "key" ? "Row key" : "Row value"}
                      value={r[k]}
                      change={(v) => updateRows(table.rows.map((row, n) => (n === i ? { ...row, [k]: v } : row)))}
                    />
                  ))}
                  <ActionMenu
                    label={`Actions for row ${i + 1}`}
                    actions={[
                      {
                        id: "remove",
                        label: "Remove row",
                        destructive: true,
                        onSelect: () => updateRows(table.rows.filter((_, n) => n !== i)),
                      },
                    ]}
                  />
                </fieldset>
              ))}
              <Button
                variant="create"
                disabled={table.rows.length >= 500}
                onClick={() => {
                  let n = 1;
                  while (table.rows.some((r) => r.key === `Key ${n}`)) n++;
                  updateRows([...table.rows, { key: `Key ${n}`, value: "" }]);
                }}
              >
                Add lookup row
              </Button>
            </>
          )}
          {value.fallback === undefined ? (
            <Button variant="create" onClick={() => set({ ...value, fallback: "" })}>
              Add fallback
            </Button>
          ) : (
            <>
              <AtomEditor
                path={[target.path, "fallback"]}
                label="Fallback"
                value={value.fallback}
                change={(fallback) => set({ ...value, fallback })}
              />
              <ActionMenu
                label="Actions for fallback"
                actions={[
                  {
                    id: "remove",
                    label: "Remove fallback",
                    destructive: true,
                    onSelect: () => set({ kind: "lookup", key: value.key, table: value.table }),
                  },
                ]}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
