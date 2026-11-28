// Pure rules of the approvals module.
import { type Context, evaluate } from "@starterkit/shared/conditions";
import type { BindingSpec } from "@starterkit/shared/contracts/workflows";

/** The rule and workflow `binding` picks for `context`: the first rule whose condition holds, else otherwise; null = no approval. */
export function pick(binding: BindingSpec, context: Context): { rule: string; workflowId: string } | null {
  const r = binding.rules.find((x) => evaluate(x.when, context));
  if (r) return { rule: r.name, workflowId: r.workflowId };
  return binding.otherwise ? { rule: "Otherwise", workflowId: binding.otherwise } : null;
}
