import { CSV_BOM } from "@starterkit/ui/lib/csv";
import { writeChunk, type WriterInput } from "./writer";

/** Wrap overflow into continuation lines, preserving data at the selected fixed column width. */
export async function writeTxt({ spec, lines, sink, signal }: WriterInput) {
  const newline = spec.output.lineEnding === "crlf" ? "\r\n" : "\n";
  if (spec.output.encoding === "utf-8-bom") await writeChunk(sink, CSV_BOM);
  for await (const line of lines) {
    signal.throwIfAborted();
    if (line.kind === "subtotal" || line.kind === "total") await writeChunk(sink, line.label + newline);
    if (line.kind === "group" || line.kind === "footer" || (line.kind === "header" && line.label !== "columns")) {
      await writeChunk(sink, line.cells.join(" ") + newline);
      continue;
    }
    const columns = line.cells.map((cell, i) => {
      const { width, align } = spec.columns[i]!.layout;
      const parts: { text: string; size: number }[] = [];
      for (const paragraph of cell.split(/\r\n|\r|\n/)) {
        const chars = [...paragraph];
        for (let pos = 0; pos < Math.max(1, chars.length); pos += width) {
          const part = chars.slice(pos, pos + width);
          parts.push({ text: part.join(""), size: part.length });
        }
      }
      return { parts, width, align };
    });
    for (let row = 0; row < Math.max(1, ...columns.map(c => c.parts.length)); row++) {
      const text = columns.map(({ parts, width, align }) => {
        const part = parts[row], pad = width - (part?.size ?? 0);
        const left = align === "right" ? pad : align === "center" ? Math.floor(pad / 2) : 0;
        return " ".repeat(left) + (part?.text ?? "") + " ".repeat(pad - left);
      }).join(spec.output.textSeparator);
      await writeChunk(sink, text + newline);
    }
  }
}
