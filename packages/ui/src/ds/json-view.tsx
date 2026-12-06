import { jsonTokens, type JsonToken } from "../lib/json-tokens";

const COLOR: Record<JsonToken["kind"], string> = { key: "text-code-keyword", string: "text-code-string", number: "text-code-number", literal: "text-code-param", plain: "text-fg-2" };
/** Read-only structured data, using the same code tokens as SqlEditor. Callers redact sensitive values first. */
export function JsonView({ code, label }: { code: string; label: string }) {
  return <pre data-slot="json-view" role="region" aria-label={label} tabIndex={0} className="scroll-quiet max-h-96 min-w-0 overflow-auto rounded-md border border-line bg-card p-3 font-mono text-body-sm leading-relaxed"><code>{jsonTokens(code).map((token, i) => <span key={i} data-token={token.kind} className={COLOR[token.kind]}>{token.text}</span>)}</code></pre>;
}
