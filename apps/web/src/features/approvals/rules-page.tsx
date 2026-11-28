"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ActionMenu, BlockedButton, EmptyState, Failure, Field, FormFooter, Notice, Panel } from "@starterkit/ui/ds";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { AddIcon, BranchIcon, EditIcon, SpinnerIcon } from "@starterkit/ui/ui/icons";
import { Input } from "@starterkit/ui/ui/input";
import { Select } from "@starterkit/ui/ui/select";
import { toast } from "@starterkit/ui/ui/toast";
import { BRAND } from "@starterkit/shared/brand";
import type { Page } from "@starterkit/shared/contracts/common";
import type { TriggerDto, TriggerListDto, WorkflowRowDto } from "@starterkit/shared/contracts/workflows";
import { NAME_MAX, RULES_MAX } from "@starterkit/shared/workflows";
import { LazyConfirmActionDialog } from "@/components/lazy-confirm";
import { LoadingShape } from "@/components/route-skeleton";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { useAuth } from "@/lib/client/auth-context";
import { useLeaveGuard } from "@/lib/client/use-leave-guard";
import { APPROVAL_TRIGGERS, APPROVALS_KEY, WORKFLOW_OPTIONS } from "@/lib/shared/queries";
import { type BindingDraft, bindingLines, bindingProblem, draftOf, newRule, toSpec } from "./binding-model";
import { ConditionEditor } from "./condition-editor";
import { RULES_SHAPE } from "./shapes";

const keyOf = (t: Pick<TriggerDto, "module" | "kind">) => `${t.module}.${t.kind}`;
const urlOf = (t: Pick<TriggerDto, "module" | "kind">) => `/api/approval-triggers/${encodeURIComponent(t.module)}/${encodeURIComponent(t.kind)}`;

/**
 * The approval rules (DEC-052): every change a module registered as needing approval, with the rules that pick a
 * workflow for it from what the change is (first rule that holds wins, then every other change). A workflow manager
 * edits them; `?change=<module.kind>` opens a change's editor.
 */
export function RulesPage() {
  const { can } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  const open = sp.get("change");
  const q = useQuery({ queryKey: APPROVAL_TRIGGERS.key, queryFn: () => api<TriggerListDto>(APPROVAL_TRIGGERS.url) });
  const skeleton = useDelayedFlag(!q.data && !q.error);
  const editingTrigger = q.data?.items.find((t) => keyOf(t) === open) ?? null;
  const close = () => router.push("/workflows/rules");

  if (q.error && !q.data) return <div className="grid gap-section"><PageHeader title="Approval rules" /><Panel><Failure title="Couldn't load the approval rules" error={q.error} source={BRAND.name} onRetry={() => void q.refetch()} /></Panel></div>;
  if (!q.data || skeleton) return <LoadingShape sections={RULES_SHAPE} shown={skeleton} />;
  return (
    <div className="grid gap-section">
      <PageHeader title="Approval rules" description="Which workflow approves each change, by what the change is. A change no rule picks needs no approval." />
      {q.error && <Notice tone="warn" live>Couldn&apos;t refresh the approval rules; showing the ones loaded before.</Notice>}
      {editingTrigger && can("workflow.manage")
        ? <BindingEditor key={keyOf(editingTrigger)} trigger={editingTrigger} onClose={close} />
        : !q.data.items.length
          ? <Panel><EmptyState icon={BranchIcon} title="No change needs approval yet" description="A change appears here once a module registers it as one that may need approval." /></Panel>
          : q.data.items.map((t) => (
            <Panel key={keyOf(t)} icon={BranchIcon} title={t.label} description={t.description}
              actions={can("workflow.manage") ? <Button asChild variant="edit" size="sm"><Link href={`/workflows/rules?change=${encodeURIComponent(keyOf(t))}`}><Icon icon={EditIcon} />Edit rules</Link></Button> : undefined}>
              <ul className="grid gap-1 text-body-sm text-fg-2">
                {bindingLines(t).map((l, i) => <li key={i}>{l}</li>)}
              </ul>
              {t.binding?.workflows.some((w) => w.archived || !w.live) && <Notice tone="warn">A workflow these rules pick is archived or has no live version: its changes are refused until the rules pick another.</Notice>}
            </Panel>
          ))}
    </div>
  );
}

/** One change's rules being edited: ordered rules (name, conditions, workflow), then every other change; Save, or remove them all. */
function BindingEditor({ trigger: t, onClose }: { trigger: TriggerDto; onClose: () => void }) {
  const qc = useQueryClient();
  const workflows = useQuery({ queryKey: WORKFLOW_OPTIONS.key, queryFn: () => api<Page<WorkflowRowDto>>(WORKFLOW_OPTIONS.url) });
  const [draft, setDraft] = useState<BindingDraft>(() => draftOf(t));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const dirty = JSON.stringify(toSpec(draft)) !== JSON.stringify(toSpec(draftOf(t)));
  const guard = useLeaveGuard(dirty && !busy);
  const why = bindingProblem(draft);
  // a rule may keep a workflow that is no longer live (it is named, and saving refuses it); new picks are live ones only
  const live = (workflows.data?.items ?? []).filter((w) => w.published && !w.archived);
  const named = (id: string) => live.find((w) => w.id === id)?.name ?? t.binding?.workflows.find((w) => w.id === id)?.name ?? "A workflow no longer live";
  const setRule = (i: number, r: Partial<BindingDraft["rules"][number]>) => setDraft((d) => ({ ...d, rules: d.rules.map((x, j) => (j === i ? { ...x, ...r } : x)) }));
  const move = (i: number, by: -1 | 1) => setDraft((d) => { const rules = [...d.rules]; [rules[i], rules[i + by]] = [rules[i + by]!, rules[i]!]; return { ...d, rules }; });
  const picker = (value: string, onChange: (v: string) => void, label: string, none?: string) => (
    <Select id={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {none !== undefined ? <option value="">{none}</option> : !value && <option value="">Pick a workflow</option>}
      {value && !live.some((w) => w.id === value) && <option value={value}>{named(value)}</option>}
      {live.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
    </Select>
  );

  async function save() {
    setBusy(true); setProblem(null);
    try {
      await api<TriggerDto>(urlOf(t), { method: "PUT", body: JSON.stringify({ spec: toSpec(draft) }) });
      await qc.invalidateQueries({ queryKey: APPROVALS_KEY });
      toast(`Saved the approval rules of ${t.label.toLowerCase()}.`);
      onClose();
    } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  }
  async function unbind() {
    await api<TriggerDto>(urlOf(t), { method: "DELETE" });
    await qc.invalidateQueries({ queryKey: APPROVALS_KEY });
    toast(`${t.label} needs no approval now.`);
    onClose();
  }

  return (
    <Panel icon={BranchIcon} title={t.label} description={t.description}
      actions={t.binding ? <ActionMenu label={`Actions for the rules of ${t.label.toLowerCase()}`} actions={[{ id: "remove", label: "Remove all rules", destructive: true, onSelect: () => setRemoving(true) }]} /> : undefined}>
      <div className="grid gap-4">
        {workflows.error && <Notice tone="warn">Couldn&apos;t load the workflows to pick from. {errorText(workflows.error)}</Notice>}
        {!workflows.isPending && !live.length && <Notice>No workflow is live yet. Publish one in Workflows, then pick it here.</Notice>}
        <ol aria-label="Rules in order" className="grid gap-list">
          {draft.rules.map((r, i) => {
            const label = `Rule ${i + 1}`;
            return (
              <li key={i} className="grid gap-3 rounded-lg border border-line bg-card p-4 shadow-xs">
                <div className="flex items-center gap-3">
                  <h3 className="min-w-0 flex-1 truncate text-body font-medium text-fg">{r.name.trim() ? `${label} · ${r.name}` : label}</h3>
                  <ActionMenu label={`Actions for rule ${i + 1}`} actions={[
                    ...(i > 0 ? [{ id: "up", label: "Move rule up", onSelect: () => move(i, -1) }] : []),
                    ...(i < draft.rules.length - 1 ? [{ id: "down", label: "Move rule down", onSelect: () => move(i, 1) }] : []),
                    { id: "remove", label: "Remove rule", destructive: true, onSelect: () => setDraft((d) => ({ ...d, rules: d.rules.filter((_, j) => j !== i) })) },
                  ]} />
                </div>
                <Field id={`rule-${i}-name`} label="Name" required>
                  <Input id={`rule-${i}-name`} value={r.name} maxLength={NAME_MAX} placeholder="Large change" onChange={(e) => setRule(i, { name: e.target.value })} />
                </Field>
                <ConditionEditor label={label} value={r.when} catalog={t.fields} disabled={false} onChange={(when) => setRule(i, { when })} />
                <Field id={`rule-${i}-workflow`} label="Use workflow" required>
                  {picker(r.workflowId, (workflowId) => setRule(i, { workflowId }), `rule-${i}-workflow`)}
                </Field>
              </li>
            );
          })}
        </ol>
        {draft.rules.length < RULES_MAX && t.fields.length > 0 && (
          <Button type="button" variant="create" size="sm" className="justify-self-start" onClick={() => setDraft((d) => ({ ...d, rules: [...d.rules, newRule(t.fields)] }))}>
            <Icon icon={AddIcon} />Add rule {draft.rules.length + 1}
          </Button>
        )}
        <Field id="rule-otherwise" label={draft.rules.length ? "Every other change" : "Every change"}>
          {picker(draft.otherwise ?? "", (v) => setDraft((d) => ({ ...d, otherwise: v || null })), "rule-otherwise", "Needs no approval")}
        </Field>
        {problem && <p role="alert" className="text-body-sm text-down-ink">{problem}</p>}
        <FormFooter className="md:-mx-6 md:-mb-6 md:px-6"
          primary={<BlockedButton type="button" reason={why} disabled={busy || !dirty} aria-busy={busy || undefined} onClick={() => void save()}>{busy && <Icon icon={SpinnerIcon} className="motion-safe:animate-spin" />}Save rules</BlockedButton>}
          cancel={<Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>} />
      </div>
      {removing && (
        <LazyConfirmActionDialog open onOpenChange={(o) => { if (!o) setRemoving(false); }} auditFields={false} reasons={[]} destructive title={`Remove the rules of ${t.label.toLowerCase()}`}
          description="Without rules this change needs no approval." impact={["The change is made at once from now on.", "Requests already waiting keep their chain."]}
          actionLabel="Remove rules" onConfirm={unbind} />
      )}
      {guard.leaving && (
        <LazyConfirmActionDialog open onOpenChange={(o) => { if (!o) guard.stay(); }} auditFields={false} reasons={[]} destructive title="Leave without saving"
          onCloseAutoFocus={(e) => { e.preventDefault(); guard.restoreFocus(); }}
          description={`Your changes to the rules of ${t.label.toLowerCase()} aren't saved.`} impact={["What you changed is discarded."]} actionLabel="Leave page" onConfirm={async () => guard.leave()} />
      )}
    </Panel>
  );
}
