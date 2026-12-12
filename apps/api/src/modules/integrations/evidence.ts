import { maskTree, readPath } from "@starterkit/shared/integrations";

const HIDDEN = "••••";
const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/** Build an ordinary-evidence projection from the actual body sent, including transport-filled values. */
export function callEvidence(body: unknown, configured: string[], privatePaths?: readonly string[]) {
  const standard = (value: unknown) => maskTree(value, configured);
  if (!privatePaths) return { request: standard(body), response: standard, externalId: (id: string | null) => id };

  const paths = new Set(privatePaths), spellings = new Set<string>();
  const declared = new Set<string>();
  let safeResponse = true;
  for (const path of paths) {
    let prefix = "";
    for (const part of path.split(".")) {
      prefix = prefix ? prefix + "." + part : part;
      declared.add(prefix);
    }
    const value = readPath(body, path);
    if (value === undefined) continue;
    if (value !== null && typeof value === "object") {
      // The mapper declares scalar leaves. An unexpected compound private value could reappear anywhere.
      safeResponse = false;
      continue;
    }
    const text = String(value);
    spellings.add(text);
    if (typeof value !== "string") continue;
    const trimmed = text.trim();
    if (DECIMAL.test(trimmed) && Number.isFinite(Number(trimmed))) spellings.add(String(Number(trimmed)));
    if (/^(true|false)$/i.test(trimmed)) spellings.add(trimmed.toLowerCase());
  }
  const nonempty = [...spellings].filter(Boolean);
  const containsPrivate = (text: string) => spellings.has(text) || nonempty.some(value => text.includes(value));

  // Use the original for privacy decisions and the connector's configured projection for ordinary scalar display.
  function project(value: unknown, masked: unknown, path: string, request: boolean): unknown {
    if (request && paths.has(path)) return HIDDEN;
    if (value === null || typeof value !== "object") return containsPrivate(String(value)) ? HIDDEN : masked;
    if (configured.includes(path)) return HIDDEN;
    if (Array.isArray(value)) return value.map((child, n) => project(child, (masked as unknown[])[n], path, request));
    const fields = masked as Record<string, unknown>;
    const entries: [string, unknown][] = [];
    for (const [key, child] of Object.entries(value)) {
      const childPath = path ? path + "." + key : key;
      if (containsPrivate(key) && !(request && declared.has(childPath))) continue;
      entries.push([key, project(child, fields[key], childPath, request)]);
    }
    return Object.fromEntries(entries);
  }

  return {
    request: project(body, standard(body), "", true),
    response: (value: unknown) => safeResponse ? project(value, standard(value), "", false) : null,
    externalId: (id: string | null) => id !== null && (!safeResponse || containsPrivate(id)) ? HIDDEN : id,
  };
}
