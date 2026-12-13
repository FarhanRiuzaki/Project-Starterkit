import type { Writable } from "node:stream";
import type { ReportLine } from "@starterkit/shared/contracts/reports";
import type { ReportSpec } from "@starterkit/shared/report-spec";

/** Fixed paper palette used by both styled file formats (design system down ink on white). */
export const REPORT_RED = "C8262F";
export type WriterInput = { spec: ReportSpec; lines: AsyncIterable<ReportLine>; sink: Writable; signal: AbortSignal; deadline?: number };
export const cellsOf = (line: ReportLine) => line.kind === "subtotal" || line.kind === "total" ? [line.label, ...line.cells] : line.cells;
export const writeChunk = (sink: Writable, chunk: string | Buffer) =>
  new Promise<void>((resolve, reject) => sink.write(chunk, (error?: Error | null) => error ? reject(error) : resolve()));
