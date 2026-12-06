import { MASK, SECRET_KEY } from "./audit";
import { presentActivityChanges, type ActivityChangeRow, type ActivityChanges } from "./audit-changes";

const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const LABEL: Record<string, string> = { id: "ID", spec: "Definition", levels: "Approval levels", groups: "Approval groups", need: "Approval requirement", kind: "Rule", n: "Required approvals", isActive: "Status", isLdap: "Directory sign-in", maker: "Draft author", people: "Referenced people", versionId: "Version ID", workflowName: "Workflow name" };
const singular: Record<string, string> = { levels: "Level", groups: "Group" };
const words = (key: string) => Object.hasOwn(LABEL, key) ? LABEL[key]! : key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, s => s.toUpperCase()).toLowerCase().replace(/^./, s => s.toUpperCase());
const technical = (key: string) => /^(id|versionId|createdAt|updatedAt|people)$/.test(key) || /(?:Id|Hash)$/.test(key);

/** Defensive redaction for both presentations; React renders the JSON as text, never as HTML. */
export const auditJson = (value: unknown): string => JSON.stringify(value ?? null, (key, v: unknown) => key && SECRET_KEY.test(key) && v != null ? MASK : v, 2);
function text(key: string, value: unknown): string {
  if (value === null) return "Not set";
  if (value === "") return key === "name" ? "Not named" : "Empty text";
  if (typeof value === "boolean") return key === "isActive" ? value ? "Active" : "Inactive" : value ? "Yes" : "No";
  if (typeof value === "string" && key === "status") {
    const names: Record<string, string> = { in_review: "In review", draft: "Draft", published: "Published", retired: "Retired", pending: "Waiting", approved: "Approved", rejected: "Rejected" };
    return Object.hasOwn(names, value) ? names[value]! : value;
  }
  if (typeof value === "string" || typeof value === "number") return String(value);
  return auditJson(value);
}
type Leaf = { label: string; text: string; identity: string; type: string };
function leaves(value: unknown, root: string, title: string, other?: unknown): { values: Map<string, Leaf>; truncated: boolean } {
  const values = new Map<string, Leaf>();
  let truncated = false;
  const add = (path: (string | number)[], label: string, value: string, original: unknown = value) => values.set(JSON.stringify(path), { label, text: value, identity: auditJson(original), type: typeof original === "string" ? "text" : typeof original });
  function walk(v: unknown, path: (string | number)[], label: string, field: string, depth: number, other?: unknown) {
    if (values.size >= 500 || depth > 12) { truncated = true; return; }
    if (SECRET_KEY.test(field) && v != null) { add(path, label, MASK); return; }
    if (Array.isArray(v)) {
      if (!v.some(object) && !(Array.isArray(other) && other.some(object)) && field !== "levels" && field !== "groups") { add(path, label, v.length ? v.map(x => text(field, x)).join("\n") : "None", v); return; }
      // Count plus positional fields preserve order and expose added/removed items in any module.
      add([...path, "#count"], label, String(v.length));
      const itemLabel = Object.hasOwn(singular, field) ? `${label.includes(" · ") ? label.slice(0, label.lastIndexOf(" · ") + 3) : ""}${singular[field]}` : label;
      v.forEach((item, i) => walk(item, [...path, i], `${itemLabel} ${i + 1}`, field, depth + 1, Array.isArray(other) ? other[i] : undefined));
      return;
    }
    if (object(v)) {
      const keys = Object.keys(v);
      if (keys.length === 0) { add(path, label, "No fields"); return; }
      if (field === "need" && (v.kind === "any" || v.kind === "all" || (v.kind === "count" && typeof v.n === "number")) && keys.every(k => k === "kind" || k === "n")) {
        add(path, label, v.kind === "any" ? "Any one approver" : v.kind === "all" ? "Every approver" : `At least ${v.n} approvers`); return;
      }
      for (const [key, child] of Object.entries(v)) walk(child, [...path, key], root === "spec" && depth === 0 ? words(key) : `${label} · ${words(key)}`, key, depth + 1, object(other) ? other[key] : undefined);
      return;
    }
    add(path, label, text(field, v), v);
  }
  walk(value, [root], title, root, 0, other);
  return { values, truncated };
}

/** Generic recursive comparison: new modules and nested fields need no bespoke component. */
export function readableActivityChanges(action: string, before: unknown, after: unknown): ActivityChanges & { technicalRows: ActivityChangeRow[]; truncated: boolean } {
  const base = presentActivityChanges(action, before, after);
  const rows: ActivityChangeRow[] = [], technicalRows: ActivityChangeRow[] = [];
  const b = object(before) ? before : {}, a = object(after) ? after : {};
  let truncated = false;
  for (const row of base.rows) {
    const target = technical(row.key) ? technicalRows : rows;
    const title = row.label === row.key ? words(row.key) : row.label;
    const snapshot = row.key === "snapshot" && (!object(before) || !object(after));
    const bv = snapshot ? before : b[row.key], av = snapshot ? after : a[row.key];
    if (!object(bv) && !object(av) && !Array.isArray(bv) && !Array.isArray(av)) { const typeChanged = row.kind === "change" && row.before === row.after && auditJson(bv) !== auditJson(av);
      target.push(typeChanged && row.kind === "change" ? { ...row, label: title, before: `${row.before} (${typeof bv === "string" ? "text" : typeof bv})`, after: `${row.after} (${typeof av === "string" ? "text" : typeof av})` } : { ...row, label: title }); continue; }
    const old = (snapshot ? before != null : Object.hasOwn(b, row.key)) ? leaves(bv, row.key, title, av) : { values: new Map<string, Leaf>(), truncated: false };
    const next = (snapshot ? after != null : Object.hasOwn(a, row.key)) ? leaves(av, row.key, title, bv) : { values: new Map<string, Leaf>(), truncated: false };
    truncated ||= old.truncated || next.truncated;
    for (const key of new Set([...old.values.keys(), ...next.values.keys()])) {
      const prev = old.values.get(key), curr = next.values.get(key);
      if (row.kind === "change" && prev?.identity === curr?.identity) continue;
      const label = (curr ?? prev)!.label;
      target.push(row.kind === "value" ? { key, label, kind: "value", value: (curr ?? prev)!.text }
        : { key, label, kind: "change", before: prev ? `${prev.text}${curr && prev.text === curr.text && prev.identity !== curr.identity ? ` (${prev.type})` : ""}` : "Not recorded", after: curr ? `${curr.text}${prev && prev.text === curr.text && prev.identity !== curr.identity ? ` (${curr.type})` : ""}` : "Not recorded" });
    }
  }
  return { heading: base.heading, rows, technicalRows, truncated, ...(!rows.length && !technicalRows.length ? { message: base.message ?? "No visible field changes were recorded." } : {}) };
}

/** Compact factual preview for every audit module; identifiers/timestamps stay in the detail. */
export function activityHighlights(action: string, before: unknown, after: unknown): string {
  const result = readableActivityChanges(action, before, after);
  const primary = [...result.rows].sort((a, b) => Number(b.key.includes("#count")) - Number(a.key.includes("#count")));
  if (!primary.length) return result.message ?? (result.technicalRows.length ? "Record details updated" : "No field changes recorded");
  const parts = primary.slice(0, 2).map(row => row.kind === "change" ? `${row.label}: ${row.before} → ${row.after}` : `${row.label}: ${row.value}`);
  const preview = parts.join(" · ").replace(/\n/g, ", ");
  return `${preview.length > 180 ? `${preview.slice(0, 177)}…` : preview}${primary.length > 2 ? ` · +${primary.length - 2} more` : ""}`;
}
