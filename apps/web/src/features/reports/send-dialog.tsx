"use client";

import { useState } from "react";
import { ConfirmActionDialog, Notice } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import type { Page } from "@starterkit/shared/contracts/common";
import type { ReportDestinationChoice, ReportFileDto, ReportSendDto } from "@starterkit/shared/contracts/reports";
import { ApiError, errorText } from "@/lib/client/api";
import { REPORTS_KEY, reportRoot } from "@/lib/shared/queries";
import { Choice } from "./controls";
import { useReportRead } from "./use-reports";

const address = (d: ReportDestinationChoice) => d.host + ":" + d.port + d.directory;
const label = (d: ReportDestinationChoice) => d.name + " · " + address(d) + " · " + d.id;
type Intent = { destination: ReportDestinationChoice; key: string };

export function SendDialog({
  space,
  file,
  previous,
  onClose,
  confirm,
}: {
  space: string;
  file: ReportFileDto;
  previous?: ReportSendDto;
  onClose: () => void;
  confirm: (destination: ReportDestinationChoice, key: string) => Promise<void>;
}) {
  const [page, setPage] = useState(1);
  const [dialogId] = useState(() => crypto.randomUUID());
  const [intent, setIntent] = useState<Intent | null>(null);
  const path =
    reportRoot(space) + "/destination-choices?pageSize=25&page=" + page + (previous ? "&destinationId=" + previous.destinationId : "");
  const q = useReportRead<Page<ReportDestinationChoice>>({ path, key: [...REPORTS_KEY, path, dialogId] });
  const options = q.data?.items ?? [];
  const selected = intent?.destination;
  function changePage(next: number) {
    setIntent(null);
    setPage(next);
  }
  return (
    <ConfirmActionDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={previous ? "Send this file again?" : "Send this file?"}
      description={
        previous?.state === "unknown"
          ? "The recipient may already have this file. Confirm with them before sending again."
          : "Confirm the destination for this report file."
      }
      reasons={[]}
      auditFields={false}
      actionLabel="Confirm send"
      impact={[file.filename, selected?.name ?? "Select a destination"]}
      unavailableReason={selected ? undefined : "Choose an available destination."}
      onConfirm={async () => {
        if (!intent) return;
        try {
          await confirm(intent.destination, intent.key);
        } catch (e) {
          if (e instanceof ApiError && (e.status === 404 || e.status === 409)) {
            setIntent(null);
            await q.refetch();
          }
          throw new Error(errorText(e));
        }
      }}
      lead={
        <div className="grid min-w-0 gap-list">
          <Choice
            label="Destination"
            value={selected?.id ?? ""}
            options={[["", "Select destination"], ...options.map((d) => [d.id, label(d)] as const)]}
            onChange={(id) => {
              const destination = options.find((d) => d.id === id);
              setIntent(destination ? { destination, key: crypto.randomUUID() } : null);
            }}
          />
          {selected && (
            <p className="break-all text-body-sm text-fg-2">
              {address(selected)}
              <br />
              Destination {selected.id} · Revision {selected.revision}
            </p>
          )}
          {q.error && (
            <Notice tone="error" live>
              {errorText(q.error)}
            </Notice>
          )}
          {q.data && q.data.total > q.data.pageSize && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" disabled={page === 1} onClick={() => changePage(page - 1)}>
                Previous destinations
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={page * q.data.pageSize >= q.data.total}
                onClick={() => changePage(page + 1)}
              >
                Next destinations
              </Button>
            </div>
          )}
        </div>
      }
    />
  );
}
