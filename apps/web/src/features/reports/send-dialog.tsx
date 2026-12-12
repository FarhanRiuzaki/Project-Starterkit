"use client";

import { useState } from "react";
import { ConfirmActionDialog, Notice } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import type { Page } from "@starterkit/shared/contracts/common";
import type { ReportDestinationChoice, ReportFileDto, ReportSendDto } from "@starterkit/shared/contracts/reports";
import { errorText } from "@/lib/client/api";
import { REPORTS_KEY, reportRoot } from "@/lib/shared/queries";
import { Choice } from "./controls";
import { useReportRead } from "./use-reports";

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
  confirm: (destination: string) => Promise<void>;
}) {
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState("");
  const path = reportRoot(space) + "/destination-choices?pageSize=25&page=" + page;
  const q = useReportRead<Page<ReportDestinationChoice>>({ path, key: [...REPORTS_KEY, path] }, !previous);
  const options = q.data?.items ?? [];
  const selected = previous ? { id: previous.destinationId, name: previous.destination } : options.find((d) => d.id === chosen);
  return (
    <ConfirmActionDialog
      open
      onOpenChange={(v) => {
        if (!v) onClose();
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
        if (selected) await confirm(selected.id);
      }}
      lead={
        previous ? undefined : (
          <div className="grid gap-list">
            <Choice
              label="Destination"
              value={selected?.id ?? ""}
              options={[["", "Select destination"], ...options.map((d) => [d.id, d.name] as const)]}
              onChange={setChosen}
            />
            {q.error && (
              <Notice tone="error" live>
                {errorText(q.error)}
              </Notice>
            )}
            {q.data && q.data.total > q.data.pageSize && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page === 1}
                  onClick={() => {
                    setChosen("");
                    setPage(page - 1);
                  }}
                >
                  Previous destinations
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page * q.data.pageSize >= q.data.total}
                  onClick={() => {
                    setChosen("");
                    setPage(page + 1);
                  }}
                >
                  Next destinations
                </Button>
              </div>
            )}
          </div>
        )
      }
    />
  );
}
