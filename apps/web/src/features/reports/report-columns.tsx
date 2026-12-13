import Link from "next/link";
import type { Column } from "@starterkit/ui/ds";
import { Icon } from "@starterkit/ui/ui/icon";
import { ArrowRightIcon } from "@starterkit/ui/ui/icons";
import { Button } from "@starterkit/ui/ui/button";
import { StatusChip } from "@starterkit/ui/ds";
import { formatBytes, formatDateTime } from "@starterkit/ui/lib/format";
import type { ReportFileDto, ReportTemplateDto } from "@starterkit/shared/contracts/reports";
import { statusChip, type StatusChipData } from "@/lib/shared/categories";
import { reportFile } from "@/lib/shared/queries";
import { reportHref } from "./use-reports";

const link = "font-medium text-fg hover:underline";
export const fileStates = {
  queued: { ...statusChip("queued","Queued"), description: "Waiting for a worker." },
  running: { ...statusChip("running","Running"), description: "Reading data and creating the file." },
  ready: { ...statusChip("ready","Ready"), description: "Available to download." },
  failed: { ...statusChip("failed","Failed"), description: "Open the file for the reason." },
  expired: { ...statusChip("expired","Expired"), description: "The retention period has ended." },
} satisfies Record<ReportFileDto["state"],StatusChipData & { description: string }>;
export const templateStates = [statusChip("active","Available"), statusChip("archived","Archived")];
export const templateColumns = (space: string): Column<ReportTemplateDto>[] => [
  { key: "name", header: "Design", sortable: true, mobile: "title", cell: r => <Link className={link} href={`${reportHref(space)}/templates/${r.id}`}>{r.name}</Link> },
  { key: "dataset", header: "Dataset", mobile: "meta", cell: r => r.dataset.key },
  { key: "status", header: "Status", mobile: "meta", cell: r => <StatusChip {...templateStates[r.archived ? 1 : 0]!} /> },
  { key: "createdAt", header: "Created", sortable: true, mobile: "meta", cell: r => formatDateTime(Date.parse(r.createdAt)) },
];
export const fileColumns = (space: string, canDownload: boolean, canFull: boolean): Column<ReportFileDto>[] => [
  { key: "name", header: "Report", mobile: "title", cell: r => <Link className={link} href={`${reportHref(space)}/files/${r.id}`}>{r.name}</Link> },
  { key: "state", header: "Status", sortable: true, mobile: "meta", cell: r => <StatusChip {...fileStates[r.state]} /> },
  { key: "format", header: "Format", mobile: "meta", cell: r => r.format.toUpperCase() },
  { key: "sample", header: "Scope", mobile: "meta", cell: r => r.sample ? "Sample" : "Report" },
  { key: "createdAt", header: "Requested", sortable: true, mobile: "meta", cell: r => formatDateTime(Date.parse(r.createdAt)) },
  { key: "bytes", header: "Size", defaultHidden: true, mobile: "meta", cell: r => formatBytes(r.bytes) },
  { key: "actions", header: "Actions", mobile: "meta", cell: r => r.state === "ready" && canDownload && (r.masking !== "full" || canFull)
    ? <Button variant="link" asChild><a href={reportFile(space, r.id).path + "/download"} download aria-label={`Download ${r.filename}`}>Download</a></Button>
    : <Button variant="link" asChild><Link href={reportHref(space) + "/files/" + r.id}>View file<Icon icon={ArrowRightIcon} /></Link></Button> },
];
