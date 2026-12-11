import { CSV_BOM, neutralizeCsvText } from "@starterkit/ui/lib/csv";
import { cellsOf, writeChunk, type WriterInput } from "./writer";

export async function writeCsvLines({ spec: { output }, lines, sink, signal }: WriterInput) {
  if (output.encoding === "utf-8-bom") await writeChunk(sink, CSV_BOM);
  const end = output.lineEnding === "crlf" ? "\r\n" : "\n";
  for await (const line of lines) {
    signal.throwIfAborted();
    const cells = cellsOf(line).map(cell => {
      const text = neutralizeCsvText(cell);
      return output.quote === "always" || text.includes(output.delimiter) || /["\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
    });
    await writeChunk(sink, cells.join(output.delimiter) + end);
  }
}
