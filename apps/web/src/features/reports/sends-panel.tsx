"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { SavedViewsMenu } from "@/components/saved-views-menu";
import { ColumnsMenu, Toolbar, ConfirmActionDialog, DataTable, Notice, Panel, StatusChip, type Column } from "@starterkit/ui/ds";
import { formatDateTime } from "@starterkit/ui/lib/format";
import { Button } from "@starterkit/ui/ui/button";
import { FileIcon } from "@starterkit/ui/ui/icons";
import type { ReportDestinationChoice, ReportFileDto, ReportSendDto } from "@starterkit/shared/contracts/reports";
import { api, errorText } from "@/lib/client/api";
import { useTableQuery } from "@/lib/client/use-table-query";
import { statusChip } from "@/lib/shared/categories";
import { reportRoot, REPORTS_KEY, reportSends } from "@/lib/shared/queries";
import { AttemptHistory } from "./attempt-history";
import { SendDialog } from "./send-dialog";
import { accessLost } from "./use-reports";

const labels = { queued: "Queued", sending: "Sending", sent: "Sent", failed: "Failed", unknown: "Unknown" };
export function SendsPanel({ space, file }: { space: string; file: ReportFileDto }) {
  const client = useQueryClient();
  const [send, setSend] = useState<ReportSendDto | "new" | null>(null);
  const [check, setCheck] = useState<ReportSendDto | null>(null);
  const t = useTableQuery<ReportSendDto, Record<string, never>>(reportSends(space, file.id), true, (rows) =>
    rows.some((r) => r.state === "queued" || r.state === "sending" || r.checking) ? 1500 : false
  );
  const root = reportRoot(space);
  async function confirm(destination: ReportDestinationChoice, idempotencyKey: string) {
    try {
      await api(root + "/files/" + file.id + "/send", {
        method: "POST",
        body: JSON.stringify({ destinationId: destination.id, destinationRevision: destination.revision, idempotencyKey }),
      });
    } finally {
      // A lost HTTP response can still have committed a reservation.
      await client.invalidateQueries({ queryKey: REPORTS_KEY });
    }
  }
  if (accessLost(t.query.error)) return <Notice tone="warn">Delivery access is unavailable.</Notice>;
  const columns: Column<ReportSendDto>[] = [
    { key: "destination", header: "Destination", mobile: "title", cell: (r) => r.destination },
    {
      key: "state",
      header: "Status",
      mobile: "meta",
      sortable: true,
      cell: (r) => <StatusChip {...statusChip(r.state === "sent" ? "success" : r.state, labels[r.state])} />,
    },
    { key: "createdAt", header: "Requested", mobile: "meta", sortable: true, cell: (r) => formatDateTime(Date.parse(r.createdAt)) },
    { key: "attempts", header: "Attempts", mobile: "meta", cell: (r) => <div className="min-w-0"><span>{r.attempts}</span><AttemptHistory send={r} /></div> },
    { key: "detail", header: "Result", mobile: "meta", cell: (r) => (r.checking ? "Checking delivery…" : (r.detail ?? "—")) },
    {
      key: "actions",
      header: "Actions",
      mobile: "meta",
      cell: (r) => (
        <div className="flex flex-wrap gap-2">
          {file.state === "ready" && r.state === "unknown" && (
            <Button variant="secondary" pending={r.checking} disabled={r.checking} onClick={() => setCheck(r)}>
              Check delivery
            </Button>
          )}
          {file.state === "ready" &&
            (r.state === "failed" || r.state === "sent" || (r.state === "unknown" && r.checkedAt && !r.checking)) && (
              <Button variant="secondary" onClick={() => setSend(r)}>
                Send again
              </Button>
            )}
        </div>
      ),
    },
  ];
  return (
    <Panel
      title="Delivery history"
      count={t.count}
      flush
      toolbar={
        <Toolbar
          end={
            <>
              <SavedViewsMenu />
              <ColumnsMenu columns={columns} hidden={t.hidden} onChange={t.setHidden} />
            </>
          }
        >
          {file.state === "ready" ? (
            <Button variant="secondary" onClick={() => setSend("new")}>
              Send file
            </Button>
          ) : null}
        </Toolbar>
      }
    >
      {t.staleError && (
        <Notice tone="warn" live>
          {errorText(t.staleError)}
        </Notice>
      )}
      <DataTable
        label="Delivery history"
        columns={columns}
        hidden={t.hidden}
        rows={t.rows}
        rowKey={(r) => r.id}
        loading={t.loading}
        paging={t.paging}
        sort={t.sort}
        onSortChange={t.onSortChange}
        empty={{ icon: FileIcon, title: "No deliveries yet", description: "Confirmed SFTP sends appear here." }}
        error={
          t.loadError ? { title: "Couldn’t load deliveries", cause: errorText(t.loadError), onRetry: () => void t.query.refetch() } : null
        }
      />
      {send && (
        <SendDialog
          space={space}
          file={file}
          previous={send === "new" ? undefined : send}
          confirm={confirm}
          onClose={() => setSend(null)}
        />
      )}
      {check && (
        <ConfirmActionDialog
          open
          onOpenChange={(v) => {
            if (!v) setCheck(null);
          }}
          title="Check delivery?"
          description="Inspect the file at the original destination."
          impact={[file.filename, check.destination, "This check only reads the remote file."]}
          reasons={[]}
          auditFields={false}
          actionLabel="Confirm check"
          onConfirm={async () => {
            await api(root + "/sends/" + check.id + "/check", { method: "POST" });
            await client.invalidateQueries({ queryKey: REPORTS_KEY });
          }}
        />
      )}
    </Panel>
  );
}
