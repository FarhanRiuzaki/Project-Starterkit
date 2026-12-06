export type JsonToken = { kind: "key" | "string" | "number" | "literal" | "plain"; text: string };
/** Lexical colour only: preserves every character, including escapes, with no HTML interpretation. */
export function jsonTokens(code: string): JsonToken[] {
  const out: JsonToken[] = [];
  const pattern = /"(?:\\.|[^"\\])*"(?:\s*:)?|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g;
  let offset = 0;
  for (const match of code.matchAll(pattern)) {
    if (match.index > offset) out.push({ kind: "plain", text: code.slice(offset, match.index) });
    const value = match[0];
    out.push({ kind: value.startsWith('"') ? value.endsWith(":") ? "key" : "string" : /^-?\d/.test(value) ? "number" : "literal", text: value });
    offset = match.index + value.length;
  }
  if (offset < code.length) out.push({ kind: "plain", text: code.slice(offset) });
  return out;
}
