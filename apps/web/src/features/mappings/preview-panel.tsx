"use client";

import { useEffect, useRef, useState } from "react";
import { CategoryChip, Notice, Panel } from "@starterkit/ui/ds";
import { JsonView } from "@starterkit/ui/ds/json-view";
import { Button } from "@starterkit/ui/ui/button";
import type { MappingSpec, MappingPreviewDto } from "@starterkit/shared/contracts/mappings";
import type { SpaceMemberDto } from "@starterkit/shared/contracts/spaces";
import type { Page } from "@starterkit/shared/contracts/common";
import { api, errorText } from "@/lib/client/api";
import { Choice, TextField } from "@/components/editor-fields";
import { categoryChip, MAPPING_MODE_LABEL } from "@/lib/shared/categories";
import { memberSampleRead } from "@/lib/shared/queries";
import { accessEnded, useScopedRead } from "@/lib/client/use-space-catalog";

type SampleProps = { space: string; value: string; onChange: (value: string) => void };

export function SampleSubject({ sourceKey, ...props }: SampleProps & { sourceKey: string }) {
  return sourceKey === "spaces.member" ? <MemberSample {...props} /> : <SubjectReference {...props} />;
}

function SubjectReference({ value, onChange }: SampleProps) {
  const [reference, setReference] = useState(value);
  return (
    <form
      className="grid min-w-0 gap-list"
      onSubmit={(event) => {
        event.preventDefault();
        if (reference.trim()) onChange(reference.trim());
      }}
    >
      <TextField
        label="Subject reference"
        value={reference}
        maxLength={128}
        onChange={(next) => {
          setReference(next);
          if (value) onChange("");
        }}
      />
      <Button type="submit" variant="secondary" disabled={!reference.trim() || reference.trim() === value}>
        Use sample
      </Button>
    </form>
  );
}

function MemberSample({ space, value, onChange }: SampleProps) {
  const [q, search] = useState("");
  const [page, setPage] = useState(1);
  const sample = memberSampleRead(space, q, page);
  const read = useScopedRead<Page<SpaceMemberDto>>(sample.key, sample.path);
  const rows = accessEnded(read.error) ? [] : (read.data?.items.filter((row) => row.active) ?? []);
  useEffect(() => {
    if (
      value &&
      (accessEnded(read.error) ||
        (!read.error && read.data && !read.data.items.some((row) => row.active && row.userId === value)))
    )
      onChange("");
  }, [read.data, read.error, value, onChange]);
  return (
    <div className="grid min-w-0 gap-list">
      <TextField
        label="Find member"
        value={q}
        maxLength={200}
        onChange={(v) => {
          search(v);
          setPage(1);
          onChange("");
        }}
      />
      <Choice
        label="Sample member"
        value={value}
        onChange={onChange}
        options={[["", "Choose a member"], ...rows.map((r) => [r.userId, r.name] as const)]}
      />
      {!!read.error && (
        <Notice tone="error" live>
          {errorText(read.error)}
        </Notice>
      )}
      {read.data && read.data.total > read.data.pageSize && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={page === 1}
            onClick={() => {
              setPage(page - 1);
              onChange("");
            }}
          >
            Previous members
          </Button>
          <Button
            variant="secondary"
            disabled={page * read.data.pageSize >= read.data.total}
            onClick={() => {
              setPage(page + 1);
              onChange("");
            }}
          >
            Next members
          </Button>
        </div>
      )}
    </div>
  );
}

export function usePreview(
  path: string,
  spec: MappingSpec,
  revision: number,
  subjectId: string,
  editable: boolean,
  enabled: boolean,
) {
  const [refresh, setRefresh] = useState(0);
  const [sample, setSample] = useState<{
    spec: MappingSpec;
    revision: number;
    subjectId: string;
    result?: MappingPreviewDto;
    error?: string;
  }>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    if (!subjectId || !enabled) return;
    const timer = setTimeout(async () => {
      setBusy(true);
      try {
        const result = await api<MappingPreviewDto>(path + "/preview", {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({ revision, subjectId, ...(editable && { spec }) }),
        });
        if (!controller.signal.aborted) setSample({ spec, revision, subjectId, result });
      } catch (e) {
        if (!controller.signal.aborted) setSample({ spec, revision, subjectId, error: errorText(e) });
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, spec, revision, subjectId, editable, enabled, refresh]);
  const matching =
    enabled && sample?.spec === spec && sample.subjectId === subjectId && sample.revision === revision ? sample : undefined;
  return {
    result: matching?.result,
    error: matching?.error,
    busy: enabled && !!subjectId && busy,
    refresh: () => {
      request.current?.abort();
      setSample(undefined);
      setRefresh((n) => n + 1);
    },
  };
}

export function PreviewPanel({ preview }: { preview: ReturnType<typeof usePreview> }) {
  const { result, error, busy } = preview;
  return (
    <Panel title="Payload preview" description="Preview uses the selected sample locally. Sensitive fields are masked.">
      <div className="grid min-w-0 gap-list">
        {error && (
          <Notice tone="error" live>
            {error}
          </Notice>
        )}
        {result?.problems.map((p, i) => (
          <Notice key={i} tone="warn">
            {p.path} · {p.message}
          </Notice>
        ))}
        {result?.trace.length ? (
          <dl className="grid min-w-0 gap-2">
            {result.trace.map((row) => (
              <div key={row.path} className="grid min-w-0 gap-1">
                <dt className="flex flex-wrap items-center gap-2 text-label wrap-anywhere">
                  {row.path}
                  <CategoryChip label={MAPPING_MODE_LABEL[row.mode]} slot={categoryChip("mappingMode", row.mode)} />
                </dt>
                <dd className="text-body-sm text-fg-2 wrap-anywhere">
                  {row.refs.join(", ")}
                  {row.refs.length ? " → " : ""}
                  {row.mode === "fixed"
                    ? "Supplied by connector"
                    : row.mode === "automatic"
                      ? "Generated on send"
                      : row.masked
                        ? "Masked"
                        : String(row.sample ?? "null")}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          !result &&
          !error && (
            <p className="text-body-sm text-fg-2">
              {busy ? "Building preview…" : "Choose a source sample to preview this mapping."}
            </p>
          )
        )}
        {result?.payload && <JsonView label="Redacted payload JSON" code={JSON.stringify(result.payload, null, 2)} />}
      </div>
    </Panel>
  );
}
