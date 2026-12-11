"use client";

import { useId, useState } from "react";
import { type ColumnFormat, type ColumnSample, DATE_PATTERNS, DEFAULT_COLUMN_FORMATS, formatColumnValue, MAX_COLUMN_DECIMALS } from "../lib/column-format";
import { Input } from "../ui/input";
import { Select } from "../ui/select";
import { Field } from "./field";
import { FormatExample } from "./format-example";

type NumberFormat = Extract<ColumnFormat, { kind: "number" }>;
const SAMPLE = { text: "Sample name", number: -1234.5, date: "2026-11-05" } satisfies Record<ColumnFormat["kind"], ColumnSample>;

function NumberFields({ id, value, onChange }: { id: string; value: NumberFormat; onChange: (format: NumberFormat) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-list @xs:grid-cols-2">
      <Field id={`${id}-decimals`} label="Decimals">
        <Input id={`${id}-decimals`} type="number" min={0} max={MAX_COLUMN_DECIMALS} step={1}
          value={draft ?? value.decimals} onBlur={() => setDraft(null)} onChange={event => {
            const { value: raw, valueAsNumber: decimals } = event.currentTarget;
            if (Number.isInteger(decimals) && decimals >= 0 && decimals <= MAX_COLUMN_DECIMALS) {
              setDraft(null);
              onChange({ ...value, decimals });
            } else {
              setDraft(raw);
            }
          }} />
      </Field>
      <Field id={`${id}-thousands`} label="Thousands separator">
        <Select id={`${id}-thousands`} value={value.thousands} onChange={event => onChange({ ...value, thousands: event.target.value as NumberFormat["thousands"] })}>
          <option value=",">Comma</option><option value=".">Period</option><option value="none">None</option>
        </Select>
      </Field>
      <Field id={`${id}-negative`} label="Negative numbers">
        <Select id={`${id}-negative`} value={value.negative} onChange={event => onChange({ ...value, negative: event.target.value as NumberFormat["negative"] })}>
          <option value="minus">Leading minus</option><option value="paren">Parentheses</option><option value="trailing">Trailing minus</option>
        </Select>
      </Field>
      <Field id={`${id}-prefix`} label="Prefix" optional>
        <Input id={`${id}-prefix`} value={value.prefix} onChange={event => onChange({ ...value, prefix: event.target.value })} />
      </Field>
      <Field id={`${id}-suffix`} label="Suffix" optional>
        <Input id={`${id}-suffix`} value={value.suffix} onChange={event => onChange({ ...value, suffix: event.target.value })} />
      </Field>
    </div>
  );
}

export type ColumnFormatFieldsProps = {
  value: ColumnFormat;
  onChange: (format: ColumnFormat) => void;
  disabled?: boolean;
  sample?: ColumnSample;
};

/** Controlled format fields with an example rendered by the same pure formatter available to output consumers. */
export function ColumnFormatFields({ value, onChange, disabled, sample = SAMPLE[value.kind] }: ColumnFormatFieldsProps) {
  const id = useId();
  return (
    <fieldset disabled={disabled} aria-label="Column format" className="@container grid min-w-0 gap-list">
      <Field id={`${id}-kind`} label="Format">
        <Select id={`${id}-kind`} value={value.kind} onChange={event => onChange(DEFAULT_COLUMN_FORMATS[event.target.value as ColumnFormat["kind"]])}>
          <option value="text">Text</option><option value="number">Number</option><option value="date">Date</option>
        </Select>
      </Field>
      {value.kind === "number" && <NumberFields id={id} value={value} onChange={onChange} />}
      {value.kind === "date" && (
        <Field id={`${id}-date`} label="Date pattern">
          <Select id={`${id}-date`} value={value.pattern} onChange={event => onChange({ ...value, pattern: event.target.value as typeof value.pattern })}>
            {DATE_PATTERNS.map(pattern => <option key={pattern}>{pattern}</option>)}
          </Select>
        </Field>
      )}
      {value.kind === "text" && (
        <Field id={`${id}-case`} label="Letter case">
          <Select id={`${id}-case`} value={value.case} onChange={event => onChange({ ...value, case: event.target.value as typeof value.case })}>
            <option value="as_is">As entered</option><option value="upper">Uppercase</option><option value="lower">Lowercase</option>
          </Select>
        </Field>
      )}
      <div className="min-w-0 wrap-anywhere"><FormatExample items={[formatColumnValue(sample, value)]} /></div>
    </fieldset>
  );
}
