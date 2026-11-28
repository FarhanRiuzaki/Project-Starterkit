// The approval rules of a trigger as the editor holds them (pure): a draft from the open change or the live binding,
// why it can't be saved yet, the spec it saves, and the rules (live or open) read back as sentences.
import { type CatalogField, type Clause, type Condition, conditionText, NO_VALUE_OPS, OPS_BY_KIND } from "@starterkit/shared/conditions";
import type { BindingSpec, TriggerDto } from "@starterkit/shared/contracts/workflows";

export type RuleDraft = { name: string; when: Condition; workflowId: string };
export type BindingDraft = { rules: RuleDraft[]; otherwise: string | null };

type Spec = { rules: BindingSpec["rules"]; otherwise: string | null };
const fromSpec = (spec: Spec): BindingDraft => ({ rules: spec.rules.map((r) => ({ ...r, when: r.when as Condition })), otherwise: spec.otherwise });
/** What the editor starts from: the open change (a draft or one waiting), else the live binding, else nothing. */
export const draftOf = (t: Pick<TriggerDto, "binding"> & { open?: TriggerDto["open"] }): BindingDraft =>
  t.open ? fromSpec(t.open.spec) : t.binding ? fromSpec(t.binding.spec) : { rules: [], otherwise: null };

/** A new rule: one condition on the first field, a comparison its kind offers. */
export const newRule = (fields: readonly CatalogField[]): RuleDraft => {
  const f = fields[0];
  return { name: "", when: { all: [{ field: f?.key ?? "", op: f ? OPS_BY_KIND[f.kind][0]! : "eq", value: "" }] }, workflowId: "" };
};

const clauses = (c: Condition): (Clause | Condition)[] => ("all" in c ? c.all : c.any);
const isClause = (x: Clause | Condition): x is Clause => "field" in x;
const hasValue = (c: Clause) => NO_VALUE_OPS.includes(c.op) || (Array.isArray(c.value) ? c.value.some((v) => v.trim()) : !!c.value?.trim());

/** Why the draft can't be saved yet (the first reason, naming the rule), or null. */
export function bindingProblem(d: BindingDraft): string | null {
  for (const [i, r] of d.rules.entries()) {
    const n = `Rule ${i + 1}`;
    if (!r.name.trim()) return `Name rule ${i + 1}.`;
    const cs = clauses(r.when).filter(isClause);
    if (!clauses(r.when).length) return `${n} needs at least one condition.`;
    if (cs.some((c) => !c.field)) return `Pick a field for every condition of ${n.toLowerCase()}.`;
    if (cs.some((c) => !hasValue(c))) return `Give a value to every condition of ${n.toLowerCase()}.`;
    if (!r.workflowId) return `Pick the workflow ${n.toLowerCase()} uses.`;
  }
  if (!d.rules.length && !d.otherwise) return "Add a rule or pick a workflow for every other change.";
  return null;
}

/** The draft as the API takes it: names trimmed, list values without blanks. */
export function toSpec(d: BindingDraft): BindingSpec {
  const clean = (c: Condition): Condition => {
    const parts = clauses(c).map((p) => (isClause(p) ? { ...p, ...(Array.isArray(p.value) ? { value: p.value.map((v) => v.trim()).filter(Boolean) } : {}) } : clean(p)));
    return "all" in c ? { all: parts } : { any: parts };
  };
  return { rules: d.rules.map((r) => ({ name: r.name.trim(), when: clean(r.when), workflowId: r.workflowId })) as BindingSpec["rules"], otherwise: d.otherwise };
}

type Named = { id: string; name: string }[];
const lines = (spec: Spec, workflows: Named, fields: readonly CatalogField[]): string[] => {
  const name = (id: string | null) => workflows.find((w) => w.id === id)?.name ?? "a workflow no longer there";
  return [
    ...spec.rules.map((r) => `${r.name}: when ${conditionText(r.when as Condition, fields).replace(/^./, (c) => c.toLowerCase())} → ${name(r.workflowId)}`),
    spec.otherwise ? `Every other change → ${name(spec.otherwise)}` : "Every other change needs no approval",
  ];
};

/** The live binding read back: one line per rule, then every other change ("needs no approval" when unbound or none). */
export function bindingLines(t: Pick<TriggerDto, "binding" | "fields">): string[] {
  return t.binding ? lines(t.binding.spec, t.binding.workflows, t.fields) : ["Needs no approval: no rule picks a workflow."];
}

/** The open change read back the same way; one that removes every rule says so. */
export function openLines(t: Pick<TriggerDto, "open" | "fields">): string[] {
  if (!t.open) return [];
  return !t.open.spec.rules.length && !t.open.spec.otherwise ? ["Removes every rule: this change needs no approval once it is published."] : lines(t.open.spec, t.open.workflows, t.fields);
}
