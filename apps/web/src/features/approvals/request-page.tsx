"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BlockedButton, Facts, Failure, Field, Notice, Panel, RelativeTime, StatusChip } from "@starterkit/ui/ds";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { Button } from "@starterkit/ui/ui/button";
import { Icon } from "@starterkit/ui/ui/icon";
import { ArrowRightIcon, SpinnerIcon, SuccessIcon } from "@starterkit/ui/ui/icons";
import { Textarea } from "@starterkit/ui/ui/textarea";
import { toast } from "@starterkit/ui/ui/toast";
import { BRAND } from "@starterkit/shared/brand";
import type { DecisionDto, RequestViewDto } from "@starterkit/shared/contracts/approvals";
import { NOTE_MAX, OVERRIDE_REASON_MAX } from "@starterkit/shared/workflows";
import { DetailNotFound } from "@/components/detail-not-found";
import { LoadingShape } from "@/components/route-skeleton";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText, isNotFound, retryUnlessNotFound } from "@/lib/client/api";
import { APPROVALS_KEY, approvalRequest } from "@/lib/shared/queries";
import { leave, useLeaveMark, useQueueReturnFor } from "./queue-return";
import { RequestChain } from "./request-chain";
import { REQUEST_SHAPE } from "./shapes";
import { REQUEST_LEGEND, requestChip } from "./use-approvals";

const LIST = { href: "/approvals", label: "Approvals" };
/** Below 768 px each fact keeps its label beside its value, so the decision comes sooner without hiding a fact. */
const PHONE_FACTS = "grid-cols-[fit-content(8rem)_minmax(0,1fr)]";
type How = "approve" | "reject" | "override";
const DONE: Record<How | "cancel", string> = { approve: "Approval given.", reject: "Request rejected.", override: "Request approved by override.", cancel: "Request cancelled." };

/**
 * One approval request (DEC-052): what it changes, the chain level by level, and the decision when the caller may
 * take one: Approve (an optional note), Reject (why), a Superadmin's Override (the reason); its asker cancels it.
 */
export function RequestPage({ id }: { id: string }) {
  const qc = useQueryClient();
  const d = approvalRequest(id);
  const q = useQuery({ queryKey: d.key, queryFn: () => api<RequestViewDto>(d.url), retry: retryUnlessNotFound });
  const skeleton = useDelayedFlag(!q.data && !q.error);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<How | "cancel" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const submitting = useRef(false);
  // A failed decision (WCAG 3.3.1, 4.1.3): its alert comes into view without the user scrolling, the page scrolled
  // only as far as it needs (never back to the top); focus stays on the button and the note is kept.
  useEffect(() => { if (problem) alert.current?.scrollIntoView({ block: "nearest" }); }, [problem]);
  const router = useRouter();
  // opened from the queue: the breadcrumb names that view and links back to it, and a decision returns there (D4)
  const from = useQueueReturnFor(id);
  useLeaveMark(id);

  async function decide(how: How | "cancel") {
    // aria-disabled keeps the trigger focused during a request; this guard also rejects repeated presses.
    if (submitting.current) return;
    submitting.current = true;
    const trigger = document.activeElement;
    const decision = trigger?.closest("section");
    setBusy(how); setProblem(null);
    try {
      const n = note.trim();
      const body = how === "override" ? { reason: n } : how === "cancel" ? undefined : n ? { note: n } : {};
      const result = await api<DecisionDto>(`/api/approval-requests/${encodeURIComponent(id)}/${how}`, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) });
      toast(DONE[how]);
      // The completed request removes this form. Move focus before clearing its note or refetching; leave a user
      // who moved outside the decision alone. The heading stays visible after the completed form disappears.
      if (how !== "cancel" && result.status !== "pending" && decision?.contains(document.activeElement)) {
        page.current?.querySelector("h1")?.focus();
      }
      setNote("");
      await qc.invalidateQueries({ queryKey: APPROVALS_KEY });
      // opened from the queue: back to it, where the row (or the next one, or the heading) gets focus
      const back = leave(id);
      if (back) router.push(back.url);
    } catch (e) {
      if (how === "cancel") throw e; // the confirm dialog shows it
      setProblem(errorText(e));
    } finally { submitting.current = false; setBusy(null); }
  }

  if (isNotFound(q.error)) return <DetailNotFound title="Approval request" noun="request" list={LIST} />;
  if (q.error && !q.data) return <div className="grid gap-section"><PageHeader title="Approval request" /><Panel><Failure title="Couldn't load this request" error={q.error} source={BRAND.name} onRetry={() => void q.refetch()} /></Panel></div>;
  const r = q.data;
  if (!r || skeleton) return <LoadingShape sections={REQUEST_SHAPE} shown={skeleton} />;
  const chip = requestChip(r.status);
  const pending = r.status === "pending";
  const mayDecide = pending && (!r.blocked || r.canOverride);
  const spin = (how: How) => busy === how && <Icon icon={SpinnerIcon} className="motion-safe:animate-spin" />;
  // What was said before this decision, above its controls (D9 within D6): the asker's note and the level before this
  // one. The chain below keeps the whole record.
  const before = r.levels[r.currentLevel - 1];
  const said: [string, string][] = [
    ...(r.note ? [["Asker's note", `“${r.note}”`] as [string, string]] : []),
    ...(before ? [[before.name ? `Level ${r.currentLevel} · ${before.name}` : `Level ${r.currentLevel}`,
      before.groups.flatMap((g) => g.approvals).map((a) => `Approved by ${a.user.name ?? "a removed user"}${a.note ? ` · “${a.note}”` : ""}`).join("; ")] as [string, string]] : []),
  ];

  return (
    <div ref={page} className="grid gap-section">
      <PageHeader title={r.subject.label} trail={from ? [{ label: from.view, href: from.url }] : []} status={<StatusChip health={chip.health} label={chip.label} />} description={`${r.trigger} · ${r.workflowName}`}
        actions={r.subject.href ? <Button asChild variant="link"><Link href={r.subject.href}>Open what it changes<Icon icon={ArrowRightIcon} /></Link></Button> : undefined}
        more={r.canCancel ? [{ label: "Cancel request", destructive: true, confirm: {
          title: `Cancel the request for ${r.subject.label}`, description: "The change is not made. You can ask again later.", impact: ["The request ends as cancelled.", "Its decisions so far stay in its history."],
          actionLabel: "Cancel request", onConfirm: () => decide("cancel"),
        } }] : []} />
      {q.error && <Notice tone="warn" live>Couldn&apos;t refresh this request; showing the last loaded one.</Notice>}
      <div className="grid items-start gap-section xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel className="xl:col-start-2 xl:row-start-1" title="Request" description={<>
          <span className={pending ? "hidden xl:inline" : undefined}>What it changes and the values its rule was checked on</span>
          {pending && <span className="wrap-anywhere xl:hidden">Current step: {r.currentLevel + 1} of {r.levels.length}{r.levels[r.currentLevel]?.name ? ` · ${r.levels[r.currentLevel]!.name}` : ""}</span>}
        </>}>
          <Facts className={PHONE_FACTS} items={[
            ["Change", r.trigger], ["Subject", r.subject.label], ["Workflow", r.workflowName], ["Picked by", r.ruleName === "Otherwise" ? "Every other change" : `Rule “${r.ruleName}”`],
            ["Asked by", r.requester?.name ?? "A removed user"], ["Asked", <RelativeTime key="at" at={Date.parse(r.requestedAt)} />],
            ...r.context.map((c) => [c.label, c.value] as [string, string]),
          ]} />
        </Panel>
        <div className="grid min-w-0 gap-section xl:col-start-1 xl:row-start-1">
          {pending && (
            <Panel icon={SuccessIcon} title="Your decision" description={r.blocked && !r.canOverride ? "You can't decide this request now." : "Each person decides one level; the one who asked never decides."}>
              {said.length > 0 && <Facts className={`${PHONE_FACTS} mb-4 border-b border-line pb-4`} items={said} />}
              {!mayDecide ? <BlockedButton type="button" reason={r.blocked}>Approve</BlockedButton> : (
                <div className="grid gap-3 md:max-w-xl">
                  <Field id="decision-note" label={r.blocked ? "Reason for the override" : "Note"} required={!!r.blocked}>
                    <Textarea id="decision-note" rows={3} value={note} limit={r.blocked ? OVERRIDE_REASON_MAX : NOTE_MAX} onChange={(e) => setNote(e.target.value)}
                      placeholder={r.blocked ? "Why you approve what is left" : "What you checked"} />
                  </Field>
                  {r.blocked && <Notice>{r.blocked} As Superadmin you can approve what is left by override, with a reason; it is recorded.</Notice>}
                  <span className={busy ? "flex flex-wrap gap-2 [&_button[aria-disabled=true]]:opacity-40" : "flex flex-wrap gap-2"}>
                    {r.blocked ? (
                      <BlockedButton type="button" variant="secondary" reason={note.trim() ? null : "Give the reason for the override."} aria-disabled={!!busy || undefined} aria-busy={busy === "override" || undefined} onClick={() => void decide("override")}>{spin("override")}Override and approve</BlockedButton>
                    ) : <>
                      <Button type="button" aria-disabled={!!busy || undefined} aria-busy={busy === "approve" || undefined} onClick={() => void decide("approve")}>{spin("approve")}Approve</Button>
                      <BlockedButton type="button" variant="caution" reason={note.trim() ? null : "Write in the note why it is rejected."} aria-disabled={!!busy || undefined} aria-busy={busy === "reject" || undefined} onClick={() => void decide("reject")}>{spin("reject")}Reject</BlockedButton>
                      {r.canOverride && <BlockedButton type="button" variant="secondary" reason={note.trim() ? null : "Write the reason for the override in the note."} aria-disabled={!!busy || undefined} aria-busy={busy === "override" || undefined} onClick={() => void decide("override")}>{spin("override")}Override and approve</BlockedButton>}
                    </>}
                  </span>
                  {problem && <p ref={alert} role="alert" className="scroll-mb-4 text-body-sm text-down-ink">{problem}</p>}
                </div>
              )}
            </Panel>
          )}
          <Panel title="Approval chain" description={`${r.levels.length} ${r.levels.length === 1 ? "level" : "levels"}, decided in order`} legend={REQUEST_LEGEND}>
            <RequestChain r={r} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
