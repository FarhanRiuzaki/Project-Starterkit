// Conditions on a field catalog (DEC-052, from the product fork): an approval binding's rules test the fields a module's
// trigger describes (its catalog), zod-free and pure. The engine evaluates a rule with it; the editor offers the
// comparisons per kind and reads a rule as a sentence. The catalog comes from the caller, never a fixed list.

export type CatalogKind = "number" | "money" | "text" | "date" | "list";
/** One field a rule may test: `key` as the request's context names it, `options` the values a list field takes. */
export type CatalogField = { key: string; label: string; kind: CatalogKind; options?: string[] };

export const OPS = ["eq", "ne", "in", "not_in", "starts_with", "contains", "gte", "gt", "lte", "lt", "empty", "not_empty"] as const;
export type Op = (typeof OPS)[number];
export const OP_TEXT: Record<Op, string> = {
  eq: "is", ne: "is not", in: "is one of", not_in: "is not one of", starts_with: "starts with", contains: "contains",
  gte: "is at least", gt: "is more than", lte: "is at most", lt: "is less than", empty: "is empty", not_empty: "is not empty",
};
/** The comparisons each kind of field offers. */
export const OPS_BY_KIND: Record<CatalogKind, readonly Op[]> = {
  money: ["gte", "gt", "lte", "lt", "eq", "ne", "empty", "not_empty"],
  number: ["gte", "gt", "lte", "lt", "eq", "ne", "empty", "not_empty"],
  date: ["gte", "gt", "lte", "lt", "eq", "empty", "not_empty"],
  text: ["eq", "ne", "in", "not_in", "starts_with", "contains", "empty", "not_empty"],
  list: ["in", "not_in", "eq", "ne", "empty", "not_empty"],
};
export const NO_VALUE_OPS: readonly Op[] = ["empty", "not_empty"];
export const LIST_OPS: readonly Op[] = ["in", "not_in"];
/** A rule tests at most this many clauses, in a group and at most one more level of groups. */
export const CLAUSES_MAX = 20;
/** A context key: lower case dot path ("project.age_days"). */
export const FIELD_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,4}$/;

export type Clause = { field: string; op: Op; value?: string | string[] };
export type Condition = { all: (Clause | Condition)[] } | { any: (Clause | Condition)[] };
/** The values a request was opened with, by catalog key (money in minor units as a decimal string). */
export type Context = Readonly<Record<string, string | number | null | undefined>>;

const isGroup = (x: Clause | Condition): x is Condition => "all" in x || "any" in x;
const norm = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
const INT = /^-?\d+$/, DEC = /^-?\d+(\.\d+)?$/;
/** -1, 0, 1: whole numbers as bigint (money in minor units), decimals as numbers, anything else as text (ISO dates sort). */
function compare(a: string, b: string): number {
  if (INT.test(a) && INT.test(b)) { const x = BigInt(a), y = BigInt(b); return x < y ? -1 : x > y ? 1 : 0; }
  if (DEC.test(a) && DEC.test(b)) return Math.sign(Number(a) - Number(b));
  return a < b ? -1 : a > b ? 1 : 0;
}
function holds(c: Clause, ctx: Context): boolean {
  const v = norm(ctx[c.field]);
  if (c.op === "empty") return v === "";
  if (c.op === "not_empty") return v !== "";
  if (v === "") return false; // a field the data doesn't have fails its clause
  const list = (Array.isArray(c.value) ? c.value : [c.value ?? ""]).map(norm);
  const one = list[0] ?? "";
  switch (c.op) {
    case "eq": return v === one;
    case "ne": return v !== one;
    case "in": return list.includes(v);
    case "not_in": return !list.includes(v);
    case "starts_with": return v.toLowerCase().startsWith(one.toLowerCase());
    case "contains": return v.toLowerCase().includes(one.toLowerCase());
    case "gte": return compare(v, one) >= 0;
    case "gt": return compare(v, one) > 0;
    case "lte": return compare(v, one) <= 0;
    case "lt": return compare(v, one) < 0;
  }
}

/** Whether `c` holds on `ctx` (a field missing from `ctx` fails its clause; nothing throws). */
export function evaluate(c: Condition, ctx: Context): boolean {
  const parts = "all" in c ? c.all : c.any;
  const ok = (p: Clause | Condition) => (isGroup(p) ? evaluate(p, ctx) : holds(p, ctx));
  return "all" in c ? parts.every(ok) : parts.some(ok);
}

/** Every field a condition reads. */
export function conditionFields(c: Condition): string[] {
  return ("all" in c ? c.all : c.any).flatMap((p) => (isGroup(p) ? conditionFields(p) : [p.field]));
}

/** A condition as a sentence: "Name starts with Q4 and Age in days is at least 30". */
export function conditionText(c: Condition, catalog: readonly CatalogField[]): string {
  const label = (k: string) => catalog.find((f) => f.key === k)?.label ?? "A field no longer offered";
  const parts = ("all" in c ? c.all : c.any).map((p) => {
    if (isGroup(p)) return `(${conditionText(p, catalog)})`;
    const v = Array.isArray(p.value) ? p.value.join(", ") : p.value ?? "";
    return NO_VALUE_OPS.includes(p.op) ? `${label(p.field)} ${OP_TEXT[p.op]}` : `${label(p.field)} ${OP_TEXT[p.op]} ${v}`;
  });
  return parts.join("all" in c ? " and " : " or ");
}
