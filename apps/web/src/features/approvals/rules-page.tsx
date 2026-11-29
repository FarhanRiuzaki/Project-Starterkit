"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ActionMenu, BlockedButton, EmptyState, Failure, Field, FormFooter, Notice, Panel, StatusChip } from "@starterkit/ui/ds";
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
import { ReviewPanel } from "@/components/review-panel";
import { LoadingShape } from "@/components/route-skeleton";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { useAuth } from "@/lib/client/auth-context";
import { useLeaveGuard } from "@/lib/client/use-leave-guard";
import { statusChip } from "@/lib/shared/categories";
import { APPROVAL_TRIGGERS, APPROVALS_KEY, WORKFLOW_OPTIONS } from "@/lib/shared/queries";
import { type BindingDraft, bindingLines, bindingProblem, draftOf, newRule, openLines, toSpec } from "./binding-model";
import { ConditionEditor } from "./condition-editor";
import { RULES_SHAPE } from "./shapes";

const keyOf = (t: Pick<TriggerDto, "module" | "kind">) => `${t.module}.${t.kind}`;

/** A change's open draft or the one waiting for approval, as a chip; none when the live rules stand alone. */
const openChip = (t: TriggerDto) => (!t.open ? null : t.open.status === "draft" ? statusChip("draft", `Draft ${t.open.version}`) : statusChip("waiting", "Waits for approval"));

/**
 * The approval rules (DEC-052): every change a module registered as needing approval, with the rules that pick a
 * workflow for it from what the change is (first rule that holds wins, then every other change). A workflow manager
 * writes a draft of them and sends it; another one publishes it (like a workflow version); until then the live rules
 * stay. `?change=<module.kind>` opens a change's editor.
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
          : q.data.items.map((t) => {
            const chip = openChip(t);
            return (
            <Panel key={keyOf(t)} icon={BranchIcon} title={t.label} description={t.description}
              actions={chip || can("workflow.manage") ? <span className="flex flex-wrap items-center gap-2">
                {chip && <StatusChip health={chip.health} label={chip.label} />}
                {can("workflow.manage") && <Button asChild variant="edit" size="sm"><Link href={`/workflows/rules?change=${encodeURIComponent(keyOf(t))}`}><Icon icon={EditIcon} />{t.open?.status === "in_review" ? "Review rules" : "Edit rules"}</Link></Button>}
              </span> : undefined}>
              <ul className="grid gap-1 text-body-sm text-fg-2">
                {bindingLines(t).map((l, i) => <li key={i}>{l}</li>)}
              </ul>
              {t.binding?.workflows.some((w) => w.archived || !w.live) && <Notice tone="warn">A workflow these rules pick is archived or has no live version: its changes are refused until the rules pick another.</Notice>}
            </Panel>
            );
          })}
    </div>
  );
}

/**
 * One change's rules: a workflow manager writes a draft (ordered rules: name, conditions, workflow; then every other
 * change), saves it and sends it for approval; another one publishes it or sends it back (ReviewPanel, as a workflow
 * version). Only the draft's maker edits it; removing every rule is a draft too. The live rules stay until published.
 */
function BindingEditor({ trigger: t, onClose }: { trigger: TriggerDto; onClose: () => void }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const workflows = useQuery({ queryKey: WORKFLOW_OPTIONS.key, queryFn: () => api<Page<WorkflowRowDto>>(WORKFLOW_OPTIONS.url) });
  const open = t.open;
  const inReview = open?.status === "in_review";
  const othersDraft = !!open && !inReview && !!open.maker && open.maker.id !== user.id;
  const editable = !inReview && !othersDraft;
  const [draft, setDraft] = useState<BindingDraft>(() => draftOf(t));
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"remove" | "discard" | null>(null);
  const dirty = editable && JSON.stringify(toSpec(draft)) !== JSON.stringify(toSpec(draftOf(t)));
  const guard = useLeaveGuard(dirty && !busy);
  const why = bindingProblem(draft);
  // a rule may keep a workflow that is no longer live (it is named, and saving refuses it); new picks are live ones only
  const live = (workflows.data?.items ?? []).filter((w) => w.published && !w.archived);
  const named = (id: string) => live.find((w) => w.id === id)?.name ?? open?.workflows.find((w) => w.id === id)?.name ?? t.binding?.workflows.find((w) => w.id === id)?.name ?? "A workflow no longer live";
  const setRule = (i: number, r: Partial<BindingDraft["rules"][number]>) => setDraft((d) => ({ ...d, rules: d.rules.map((x, j) => (j === i ? { ...x, ...r } : x)) }));
  const move = (i: number, by: -1 | 1) => setDraft((d) => { const rules = [...d.rules]; [rules[i], rules[i + by]] = [rules[i + by]!, rules[i]!]; return { ...d, rules }; });
  const picker = (value: string, onChange: (v: string) => void, label: string, none?: string) => (
    <Select id={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {none !== undefined ? <option value="">{none}</option> : !value && <option value="">Pick a workflow</option>}
      {value && !live.some((w) => w.id === value) && <option value={value}>{named(value)}</option>}
      {live.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
    </Select>
  );
  const lower = t.label.toLowerCase();

  /** Runs a step on the change; the answer replaces this trigger in the list. */
  async function run(label: string, path: string, init: RequestInit, done: string): Promise<boolean> {
    setBusy(label); setProblem(null);
    try {
      const next = await api<TriggerDto>(`/api/approval-triggers/${encodeURIComponent(t.module)}/${encodeURIComponent(t.kind)}${path}`, init);
      qc.setQueryData<TriggerListDto>(APPROVAL_TRIGGERS.key, (l) => (l ? { items: l.items.map((x) => (keyOf(x) === keyOf(next) ? next : x)) } : l));
      void qc.invalidateQueries({ queryKey: APPROVALS_KEY });
      setDraft(draftOf(next));
      toast(done);
      return true;
    } catch (e) {
      if (label === "save") setProblem(errorText(e)); else toast.error(errorText(e));
      return false;
    } finally { setBusy(null); }
  }
  const save = () => run("save", "", { method: "PUT", body: JSON.stringify({ spec: toSpec(draft) }) }, `Saved the draft of the approval rules of ${lower}.`);
  const submit = () => run("submit", "/draft/submit", { method: "POST" }, "Sent for approval.");
  const menu = [
    ...(open && !inReview && !othersDraft ? [{ id: "discard", label: "Discard draft", destructive: true, onSelect: () => setConfirm("discard") }] : []),
    ...(t.binding && editable ? [{ id: "remove", label: "Remove all rules", destructive: true, onSelect: () => setConfirm("remove") }] : []),
  ];

  return (
    <Panel icon={BranchIcon} title={t.label} description={t.description}
      actions={menu.length ? <ActionMenu label={`Actions for the rules of ${lower}`} actions={menu} /> : undefined}>
      <div className="grid gap-4">
        {t.binding && open && (
          <div className="grid gap-1">
            <h3 className="text-body-sm font-medium text-fg">Live rules</h3>
            <ul className="grid gap-1 text-body-sm text-fg-2">{bindingLines(t).map((l, i) => <li key={i}>{l}</li>)}</ul>
          </div>
        )}
        {inReview && open && (
          <>
            <div className="grid gap-1">
              <h3 className="text-body-sm font-medium text-fg">Rules waiting for approval</h3>
              <ul className="grid gap-1 text-body-sm text-fg-2">{openLines(t).map((l, i) => <li key={i}>{l}</li>)}</ul>
            </div>
            <ReviewPanel open={open} blocked={t.reviewBlocked} overrideOnly={t.overrideOnly} busy={busy} title={`Draft ${open.version} of these rules waits for approval`} noun="change"
              onDecide={(how, body) => run(how, `/review/${how}`, { method: "POST", body: JSON.stringify(body) }, how === "approve" ? `The approval rules of ${lower} are live.` : "Sent back to its maker.")} />
          </>
        )}
        {othersDraft && open && (
          <>
            <Notice>This draft is {open.maker?.name ?? "someone else"}&apos;s. They send it for approval or discard it; then you can start your own.</Notice>
            <ul className="grid gap-1 text-body-sm text-fg-2">{openLines(t).map((l, i) => <li key={i}>{l}</li>)}</ul>
          </>
        )}
        {editable && <>
        {open?.reviewComment && <Notice tone="warn">Sent back by {open.decidedBy?.name ?? "a reviewer"}: “{open.reviewComment}”</Notice>}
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
        {open && !draft.rules.length && !draft.otherwise && <Notice>This draft removes every rule: once published, this change needs no approval.</Notice>}
        {problem && <p role="alert" className="text-body-sm text-down-ink">{problem}</p>}
        <FormFooter className="md:-mx-6 md:-mb-6 md:px-6"
          primary={(() => {
            // one primary: Save draft while something is unsaved, then Send for approval
            const saving = dirty || !open;
            return (
              <BlockedButton type="button" reason={saving ? why : null} pending={busy === "save" || busy === "submit"}
                disabled={(!!busy && busy !== "save" && busy !== "submit") || (saving && !dirty)}
                onClick={() => void (saving ? save() : submit())}>
                {(busy === "save" || busy === "submit") && <Icon icon={SpinnerIcon} className="motion-safe:animate-spin" />}{saving ? "Save draft" : "Send for approval"}
              </BlockedButton>
            );
          })()}
          cancel={<Button type="button" variant="ghost" disabled={!!busy} onClick={onClose}>Close</Button>} />
        </>}
        {!editable && <div className="flex justify-end"><Button type="button" variant="ghost" onClick={onClose}>Close</Button></div>}
      </div>
      {confirm === "remove" && (
        <LazyConfirmActionDialog open onOpenChange={(o) => { if (!o) setConfirm(null); }} auditFields={false} reasons={[]} destructive title={`Remove the rules of ${lower}`}
          description="This writes a draft that removes every rule. Another workflow manager approves it; until then the live rules stay."
          impact={["Once published, the change is made at once.", "Requests already waiting keep their chain."]}
          actionLabel="Remove rules" onConfirm={async () => { await run("remove", "", { method: "DELETE" }, "Removal drafted. Send it for approval."); }} />
      )}
      {confirm === "discard" && (
        <LazyConfirmActionDialog open onOpenChange={(o) => { if (!o) setConfirm(null); }} auditFields={false} reasons={[]} destructive title={`Discard draft ${open?.version ?? ""}`}
          description="The changes in this draft go. The live rules keep deciding." impact={["Nothing about the live rules changes."]}
          actionLabel="Discard draft" onConfirm={async () => { await run("discard", "/draft/discard", { method: "POST" }, "Draft discarded."); }} />
      )}
      {guard.leaving && (
        <LazyConfirmActionDialog open onOpenChange={(o) => { if (!o) guard.stay(); }} auditFields={false} reasons={[]} destructive title="Leave without saving"
          onCloseAutoFocus={(e) => { e.preventDefault(); guard.restoreFocus(); }}
          description={`Your changes to the rules of ${lower} aren't saved.`} impact={["What you changed is discarded."]} actionLabel="Leave page" onConfirm={async () => guard.leave()} />
      )}
    </Panel>
  );
}
