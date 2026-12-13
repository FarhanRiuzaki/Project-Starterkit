import type { ReportLine, ReportSpec } from "./contracts/reports";

/** One logical report line can wrap onto several fixed-width physical lines. */
export function* reportTextLines(spec: ReportSpec, line: ReportLine): Generator<string> {
  if (line.kind === "subtotal" || line.kind === "total") yield line.label;
  if (line.kind === "group" || line.kind === "footer" || (line.kind === "header" && line.label !== "columns")) {
    yield line.cells.join(" ");
    return;
  }
  const columns = line.cells.map((cell, i) => {
    const layout = spec.columns[i]!.layout;
    const heading = line.kind === "header";
    const fit = layout.fit && (!heading || layout.headerWidth === undefined);
    const width = heading ? layout.headerWidth ?? layout.width : layout.width;
    const zeroPad = !heading && layout.pad === "0" && typeof line.values[i] === "number";
    const parts: { text: string; size: number }[] = [];
    for (const paragraph of cell.split(/\r\n|\r|\n/)) {
      const chars = [...paragraph];
      if (fit) {
        parts.push({ text: paragraph, size: chars.length });
        continue;
      }
      for (let pos = 0; pos < Math.max(1, chars.length); pos += width) {
        const part = chars.slice(pos, pos + width);
        parts.push({ text: part.join(""), size: part.length });
      }
    }
    return { parts, width, align: layout.align, fit, zeroPad };
  });
  for (let row = 0; row < Math.max(1, ...columns.map(c => c.parts.length)); row++) {
    const text = columns.map(({ parts, width, align, fit, zeroPad }) => {
      const part = parts[row], pad = width - (part?.size ?? 0);
      const value = part?.text ?? "";
      if (fit) return value;
      if (zeroPad && part) return value.startsWith("-") ? "-" + "0".repeat(pad) + value.slice(1) : "0".repeat(pad) + value;
      const left = align === "right" ? pad : align === "center" ? Math.floor(pad / 2) : 0;
      return " ".repeat(left) + value + " ".repeat(pad - left);
    }).join(spec.output.textSeparator);
    yield text;
  }
}
