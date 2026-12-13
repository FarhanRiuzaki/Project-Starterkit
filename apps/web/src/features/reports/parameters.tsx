import { useId } from "react";
import { reportPatterns } from "@starterkit/shared/report-spec";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import type { ReportSpec, PreviewReportBody } from "@starterkit/shared/contracts/reports";
import { Field } from "@starterkit/ui/ds";
import { Input } from "@starterkit/ui/ui/input";
import { TextField } from "./controls";

export function parseParameters(raw: string): PreviewReportBody["parameters"] {
  const values: unknown = JSON.parse(raw);
  if (!values || Array.isArray(values) || typeof values !== "object") throw new SyntaxError();
  // Zod records omit this exact reserved key, including its value, before validation.
  Reflect.deleteProperty(values, "__proto__");
  for (const [key,value] of Object.entries(values)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)) throw new SyntaxError();
    if (value === null || typeof value === "boolean" || Number.isFinite(value)) continue;
    if (typeof value !== "string" || value.length > REPORT_LIMITS.resultLength) throw new SyntaxError();
  }
  return values as PreviewReportBody["parameters"];
}

export function parameterKeys(spec: ReportSpec) {
  return new Set([spec.output.filename,...reportPatterns(spec).map(item => item.pattern)].flatMap(pattern =>
    [...pattern.matchAll(/\{param\.([A-Za-z][A-Za-z0-9_]{0,63})\}/g)].map(match => match[1]!)));
}

export function reportParameters(spec: ReportSpec, raw: string) {
  return parameterKeys(spec).size ? parseParameters(raw) : {};
}

export function ParameterFields({ spec, raw, onChange }: { spec: ReportSpec; raw: string; onChange: (s: string) => void }) {
  const id = useId();
  const keys = parameterKeys(spec);
  if (!keys.size) return null;
  let values: Record<string,unknown> | null = null;
  let invalid = false;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) values = parsed as Record<string,unknown>;
    parseParameters(raw);
  } catch { invalid = true; }
  return <fieldset className="grid min-w-0 gap-list">
    <legend className="mb-2 text-label">Report parameters</legend>
    {[...keys].map(key => {
      const entry = values && Object.hasOwn(values,key) ? values[key] : null;
      const scalar = entry === null || typeof entry === "string" || typeof entry === "boolean" || Number.isFinite(entry);
      const value = scalar ? String(entry ?? "") : "";
      const error = !scalar ? "Enter a scalar value." : value.length > REPORT_LIMITS.resultLength ? `Enter at most ${REPORT_LIMITS.resultLength.toLocaleString("en-US")} characters.` :
        !values ? "Correct the JSON under Advanced parameter values." : undefined;
      return <Field key={key} id={`${id}-${key}`} label={key} error={error}>
        <Input id={`${id}-${key}`} value={value} disabled={!values} onChange={e => onChange(JSON.stringify({ ...values,[key]: e.target.value }))} />
      </Field>;
    })}
    <details><summary className="cursor-pointer py-2 text-body-sm">Advanced parameter values</summary>
      <TextField label="Parameter JSON" note="Use JSON to supply numbers, booleans or null." value={raw} error={invalid ? "Enter a JSON object with scalar values." : undefined} onChange={onChange} />
    </details>
  </fieldset>;
}
