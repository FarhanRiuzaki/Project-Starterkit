"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { isSuperadmin } from "@starterkit/shared/permissions";
import type { MappingDetailDto, MappingVersionDto, MappingSourceDto } from "@starterkit/shared/contracts/mappings";
import { EditorLayout, ErrorState, MappingList, Notice, Panel, Segmented, StatusChip } from "@starterkit/ui/ds";
import { FieldMap } from "@starterkit/ui/flow";
import { JsonView } from "@starterkit/ui/ds/json-view";
import { copyText } from "@starterkit/ui/lib/clipboard";
import { Icon } from "@starterkit/ui/ui/icon";
import { RefreshIcon } from "@starterkit/ui/ui/icons";
import { Button } from "@starterkit/ui/ui/button";
import { toast } from "@starterkit/ui/ui/toast";
import { useDelayedFlag } from "@starterkit/ui/motion";
import { Choice } from "@/components/editor-fields";
import { LoadingShape } from "@/components/route-skeleton";
import { LazyConfirmActionDialog } from "@/components/lazy-confirm";
import { ReviewPanel } from "@/components/review-panel";
import { PageHeader } from "@/components/shell/page-header";
import { api, errorText } from "@/lib/client/api";
import { accessEnded } from "@/lib/client/use-space-catalog";
import { useLeaveGuard } from "@/lib/client/use-leave-guard";
import { mappingVersionChip } from "@/lib/shared/categories";
import { mappingHref, mappingRoot, MAPPINGS_KEY } from "@/lib/shared/queries";
import { SampleSubject, PreviewPanel, usePreview } from "./preview-panel";
import {
  changeOperation,
  connectField,
  graphOf,
  operationChoices,
  samePin,
  setValue,
  type OperationChoice,
  type MappingEdit,
} from "./mapping-model";
import { NumericDraftContext, SourceInspector } from "./source-inspector";
import { MAPPING_EDITOR_SHAPE } from "./shapes";
import { TestRequest } from "./test-request";
import { useMappingDraft } from "./use-mapping-draft";
import { useMappingAccess, useMappingCatalog, useMappingRead } from "./use-mappings";

const saveLabel = {
  saved: "Saved",
  waiting: "Waiting to save",
  saving: "Saving draft",
  failed: "Couldn’t save draft",
  conflict: "A newer revision is available",
};
export function MappingEditor({ space, id, versionId }: { space: string; id: string; versionId: string }) {
  const access = useMappingAccess(space),
    base = `${mappingRoot(space)}/${id}`,
    path = `${base}/versions/${versionId}`;
  const info = useMappingRead<MappingDetailDto>(base, access.view),
    ver = useMappingRead<MappingVersionDto>(path, access.view);
  const { sources, bindings } = useMappingCatalog(space, access.view);
  const reads = [access.query, info, ver, sources, bindings];
  const error = reads.find((r) => r.error)?.error;
  const loading = useDelayedFlag(reads.some((r) => r.isPending));
  if (reads.some((r) => accessEnded(r.error)) || (!access.query.isPending && !access.query.error && !access.view))
    return <Notice tone="warn">You no longer have access to this mapping.</Notice>;
  if (error && reads.some((r) => !r.data))
    return (
      <ErrorState
        title="Couldn’t open mapping"
        cause={errorText(error)}
        onRetry={() => {
          for (const q of reads) void q.refetch();
        }}
      />
    );
  if (!info.data || !ver.data || !sources.data || !bindings.data)
    return <LoadingShape sections={MAPPING_EDITOR_SHAPE} shown={loading} />;
  return (
    <>
      {error && (
        <Notice tone="warn" live>
          Couldn’t refresh the editor. {errorText(error)}
        </Notice>
      )}
      <Editor
        key={path}
        {...{ space, path, access }}
        mapping={info.data}
        version={ver.data}
        sources={sources.data}
        operations={operationChoices(bindings.data)}
      />
    </>
  );
}
function Editor({
  space,
  path,
  access,
  mapping,
  version,
  sources,
  operations,
}: {
  space: string;
  path: string;
  access: ReturnType<typeof useMappingAccess>;
  mapping: MappingDetailDto;
  version: MappingVersionDto;
  sources: MappingSourceDto[];
  operations: OperationChoice[];
}) {
  const client = useQueryClient(),
    router = useRouter(),
    href = `${mappingHref(space)}/${mapping.id}`;
  const own = version.makerId === access.auth.user.id,
    editable = own && access.edit && !mapping.archived && version.status === "draft";
  const draft = useMappingDraft(path, version, editable),
    { spec, state } = draft;
  const [invalidNumbers, setInvalidNumbers] = useState<ReadonlyMap<string, string>>(() => new Map());
  const malformed = editable && invalidNumbers.size > 0;
  function updateNumber(key: string, raw: string | null) {
    setInvalidNumbers((current) => {
      if (raw === null && !current.has(key)) return current;
      const next = new Map(current);
      if (raw === null) next.delete(key);
      else next.set(key, raw);
      return next;
    });
  }
  const guard = useLeaveGuard(editable && (malformed || state.kind !== "saved"));
  const [selected, select] = useState<string | null>(null),
    [view, setView] = useState<"map" | "list">("list");
  const [info, explain] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState<string | null>(null);
  const lock = useRef(false);
  const [subject, setSubject] = useState(""),
    [proposal, propose] = useState<ReturnType<typeof changeOperation> | null>(null);
  const [combine, setCombine] = useState<MappingEdit | null>(null);
  const [reload, setReload] = useState(false);
  const source = sources.find((s) => s.key === spec.source.key && s.version === spec.source.version);
  const op = operations.find((o) => samePin(o.pin, spec.operation)),
    target = op?.targets.find((t) => t.path === selected);
  const preview = usePreview(
    path,
    spec,
    editable ? state.revision : version.revision,
    subject,
    editable,
    !malformed && !!source && !!op && access.active && !mapping.archived,
  );
  const graph = graphOf(spec, source, op?.targets ?? [], preview.result);
  const props = {
    graph,
    selected,
    onSelect: select,
    readOnly: !editable || !op,
    onConnect: (key: string, p: string) => {
      const change = connectField(spec, key, p);
      if (change.confirmLookup) {
        setCombine(change);
        return;
      }
      draft.edit(change.next);
      explain(change.explanation ?? "");
    },
    onRemove: (p: string) => draft.edit(setValue(spec, p, null)),
  };
  async function run(action: string, task: () => Promise<void>) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(action);
    setError("");
    try {
      await task();
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }
  async function update(action: string, body: object) {
    const revision = await draft.flush();
    const next = await api<MappingVersionDto>(path + "/" + action, {
      method: "POST",
      body: JSON.stringify({ ...body, revision }),
    });
    client.setQueryData([...MAPPINGS_KEY, path], next);
    await client.invalidateQueries({ queryKey: MAPPINGS_KEY });
  }
  const selfReview = own || version.submittedBy === access.auth.user.id;
  const overrideOnly = selfReview && isSuperadmin(access.auth.user.roles);
  const blocked =
    !access.publish || mapping.archived
      ? "A mapping publisher in the active space can review this version."
      : selfReview && !overrideOnly
        ? "Another mapping publisher must review your submission."
        : null;
  return (
    <div className="grid min-w-0 gap-section">
      <PageHeader
        title={mapping.name}
        status={<StatusChip {...mappingVersionChip(version.status)} />}
        description={`Version ${version.version} · ${source?.label ?? spec.source.key}`}
        actions={
          editable && (
            <Button
              pending={busy === "submit"}
              disabled={malformed || !subject || !op || !!busy || state.kind === "conflict" || state.kind === "failed"}
              onClick={() => void run("submit", () => update("submit", { subjectId: subject }))}
            >
              Submit for review
            </Button>
          )
        }
        more={
          editable
            ? [
                {
                  label: "Discard draft",
                  destructive: true,
                  confirm: {
                    title: "Discard draft?",
                    description: "This removes the draft and its field mappings.",
                    onConfirm: async () => {
                      const revision = await draft.flush();
                      await api(path, { method: "DELETE", body: JSON.stringify({ revision }) });
                      router.replace(mapping.versions.length === 1 ? mappingHref(space) : href);
                      void client.invalidateQueries({ queryKey: MAPPINGS_KEY });
                    },
                  },
                },
              ]
            : []
        }
      />
      {error && (
        <Notice tone="error" live>
          {error}
        </Notice>
      )}
      {malformed && (
        <div className="grid justify-items-start gap-2">
          <Notice tone="warn" live>
            Correct the unfinished numeric values in Settings before submitting or previewing.
          </Notice>
          <Button variant="secondary" onClick={() => setInvalidNumbers(new Map())}>
            Keep last valid numbers
          </Button>
        </div>
      )}
      {version.reviewComment && <Notice>Review comment · {version.reviewComment}</Notice>}
      {!op && (
        <Notice tone="warn">
          The pinned connector operation is unavailable or has changed. Choose a current operation in an editable draft before
          submitting.
        </Notice>
      )}
      {!source && <Notice tone="warn">The pinned source version is unavailable.</Notice>}
      {editable && (
        <section aria-label="Draft changes" className="flex flex-wrap items-center gap-2">
          <span role="status" className="text-body-sm text-fg-2">
            {malformed ? "Unfinished numeric input" : saveLabel[state.kind]} · Revision {state.revision}
          </span>
          <Button
            variant="secondary"
            disabled={!draft.canUndo || !!busy}
            onClick={() => {
              draft.undo();
              explain("");
            }}
          >
            Undo
          </Button>
          <Button variant="secondary" disabled={!draft.canRedo || !!busy} onClick={draft.redo}>
            Redo
          </Button>
          {state.kind === "failed" && (
            <>
              <Notice tone="error">{errorText(state.error)}</Notice>
              <Button variant="secondary" onClick={draft.retry}>
                <Icon icon={RefreshIcon} />
                Retry save
              </Button>
            </>
          )}
          {state.kind === "conflict" && (
            <>
              <Button
                variant="secondary"
                onClick={async () => {
                  if (await copyText(JSON.stringify(state.local, null, 2))) toast.success("Local draft copied");
                  else toast.error("Clipboard unavailable");
                }}
              >
                Copy local JSON
              </Button>
              <Button variant="secondary" onClick={() => setReload(true)}>
                Reload saved version
              </Button>
            </>
          )}
        </section>
      )}
      {info && <Notice live>{info}</Notice>}
      <fieldset
        disabled={!!busy}
        className="grid min-w-0 rounded-md border border-line bg-card xl:max-h-[70svh] xl:overflow-hidden"
      >
        <EditorLayout
          readOnly={!editable}
          selectionLabel={selected ?? "Target settings"}
          catalog={
            <div className="grid min-w-0 gap-list">
              <Choice
                label="Connector operation"
                value={op?.id ?? ""}
                options={[["", "Choose an operation"], ...operations.map((o) => [o.id, o.label] as const)]}
                onChange={(id) => {
                  const next = operations.find((o) => o.id === id);
                  if (next) propose(changeOperation(spec, next.pin, next.targets, op?.targets));
                }}
              />
              <h3 className="text-label">{source?.label ?? spec.source.key}</h3>
              <ul className="grid gap-2">
                {source?.fields.map((f) => (
                  <li key={f.key} className="text-body-sm">
                    {f.label} · {f.type}
                    {f.sensitive ? " · Masked" : ""}
                  </li>
                ))}
              </ul>
            </div>
          }
          canvas={
            <div className="grid min-w-0 gap-list">
              <Segmented
                label="Mapping view"
                value={view}
                onChange={setView}
                options={[
                  { value: "list", label: "List" },
                  { value: "map", label: "Map" },
                ]}
              />
              {view === "list" ? <MappingList {...props} /> : <FieldMap {...props} />}
            </div>
          }
          inspector={
            target && source ? (
              <NumericDraftContext.Provider value={{ invalid: invalidNumbers, update: updateNumber }}>
                <SourceInspector key={target.path} {...{ spec, target }} fields={source.fields} change={draft.edit} />
              </NumericDraftContext.Provider>
            ) : (
              <p className="text-body-sm text-fg-2">Select a target to edit its value.</p>
            )
          }
        />
      </fieldset>
      {version.status === "in_review" && (
        <ReviewPanel
          open={{
            version: version.version,
            submittedAt: version.submittedAt,
            submittedBy: { name: version.submittedBy === access.auth.user.id ? "you" : "the mapping maker" },
          }}
          {...{ blocked, overrideOnly, busy }}
          onDecide={(how, body) => run(how, () => update(`review/${how}`, body))}
        />
      )}
      {access.active && !mapping.archived && (
        <Panel title="Source sample">
          <div className="grid min-w-0 gap-list md:max-w-lg">
            <SampleSubject sourceKey={spec.source.key} space={space} value={subject} onChange={setSubject} />
            <Button variant="secondary" pending={preview.busy} disabled={malformed || !subject || !op} onClick={preview.refresh}>
              Refresh preview
            </Button>
          </div>
        </Panel>
      )}
      {!malformed && <PreviewPanel preview={preview} />}
      {access.test && !mapping.archived && version.status === "published" && op?.dev && (
        <TestRequest
          key={subject}
          actorId={access.auth.user.id}
          path={path}
          href={href}
          subject={subject}
          destination={op.label}
        />
      )}
      <details className="min-w-0">
        <summary className="cursor-pointer py-2 text-label">Mapping specification</summary>
        <JsonView label="Mapping specification" code={JSON.stringify(spec, null, 2)} />
      </details>
      {proposal && editable && (
        <LazyConfirmActionDialog
          open
          onOpenChange={(open) => {
            if (!open) propose(null);
          }}
          title="Change connector operation?"
          description="The draft will use the selected connector publication."
          impact={
            proposal.invalidated.length
              ? proposal.invalidated.map((p) => `Remove mapping for ${p}`)
              : ["All current target assignments can be retained."]
          }
          reasons={[]}
          auditFields={false}
          actionLabel="Change operation"
          onConfirm={async () => {
            draft.edit(proposal.next);
            propose(null);
            explain("Connector operation changed. Choose Undo to restore the previous mappings.");
          }}
        />
      )}
      {combine && editable && (
        <LazyConfirmActionDialog
          open
          onOpenChange={(open) => {
            if (!open) setCombine(null);
          }}
          title="Replace lookup with a template?"
          description={combine.explanation!}
          reasons={[]}
          auditFields={false}
          impact={["Undo restores the original lookup assignment, including its fallback."]}
          actionLabel="Replace lookup"
          onConfirm={async () => {
            draft.edit(combine.next);
            setCombine(null);
            explain("Lookup replaced with a template. Choose Undo to restore the lookup.");
          }}
        />
      )}
      {reload && (
        <LazyConfirmActionDialog
          open
          onOpenChange={setReload}
          title="Reload saved version?"
          description="Copy any local edits you want to keep before reloading."
          reasons={[]}
          auditFields={false}
          impact={["The saved draft will replace your local edits."]}
          actionLabel="Reload saved version"
          onConfirm={async () => {
            const saved = await draft.reload();
            client.setQueryData([...MAPPINGS_KEY, path], saved);
            setReload(false);
          }}
        />
      )}
      {guard.leaving && (
        <LazyConfirmActionDialog
          open
          onOpenChange={(v) => {
            if (!v) guard.stay();
          }}
          title="Leave without saving?"
          description="Your mapping contains unsaved changes."
          reasons={[]}
          auditFields={false}
          impact={["Unsaved edits will be discarded."]}
          actionLabel="Leave page"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            guard.restoreFocus();
          }}
          onConfirm={async () => guard.leave()}
        />
      )}
    </div>
  );
}
