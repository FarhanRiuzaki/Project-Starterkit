import { useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import type { ReportFileDto, PreviewReportBody } from "@starterkit/shared/contracts/reports";
import { api } from "@/lib/client/api";
import { REPORTS_KEY } from "@/lib/shared/queries";
import { reportHref } from "./use-reports";

type FileInput = { templateId: string } | { revision: number };
export function useFileRequest(space: string) {
  const router = useRouter();
  const client = useQueryClient();
  const pending = useRef<{ signature: string; key: string } | null>(null);
  return async (path: string, input: FileInput, masking: ReportFileDto["masking"], parameters: PreviewReportBody["parameters"]) => {
    const body = { ...input, masking, parameters };
    const signature = JSON.stringify([path,body]);
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    const file = await api<ReportFileDto>(path, { method: "POST", body: JSON.stringify({ ...body, idempotencyKey: pending.current.key }) });
    pending.current = null;
    void client.invalidateQueries({ queryKey: REPORTS_KEY });
    router.push(`${reportHref(space)}/files/${file.id}`);
  };
}
