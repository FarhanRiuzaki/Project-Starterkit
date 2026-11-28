// Maker-checker versions of a spec (a module's versioned config): its hash, the step a status allows, and why the
// contract refused a spec, in words for a person. Pure.
import { createHash } from "node:crypto";
import { $ZodError } from "zod/v4/core";

/** draft → in_review → published (the one before it retires); a reject sends in_review back to draft. */
export const VERSION_STATUSES = ["draft", "in_review", "published", "retired"] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];

/** `v` with every object's keys sorted, at any depth; arrays keep their order (field order means something). */
const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical)
    : v !== null && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
      : v;

/** SHA-256 (hex) of the spec as canonical JSON: the same spec gives the same hash whatever order its keys came in. */
export const specHash = (spec: unknown): string => createHash("sha256").update(JSON.stringify(canonical(spec))).digest("hex");

/** The status a version must be in for each step: edit and submit a draft; approve or reject one in review. */
const FROM = { edit: "draft", submit: "draft", approve: "in_review", reject: "in_review" } as const satisfies Record<string, VersionStatus>;
export type VersionStep = keyof typeof FROM;
export const canStep = (step: VersionStep, status: VersionStatus): boolean => FROM[step] === status;

/**
 * Why the contract refused a spec, naming the field ("Check limits.max: Use a whole number."), when the reason
 * was written for a person (a refine or a pattern with its own message); null for any other schema miss (the fixed 400).
 * `root` is where the spec sits in the body.
 * `place` names the spot in words instead (a builder's "Step 2, condition 1"), the sentence then reads "<place>: <why>".
 */
export function specIssue(e: unknown, root = "spec", place?: (path: PropertyKey[]) => string): string | null {
  if (!(e instanceof $ZodError)) return null;
  // a union (the preview body) holds each option's issues, with paths relative to the union's
  type Issue = (typeof e.issues)[number];
  // a record's refused key (an attrs name) holds its own issues, at the key's path
  const flat = (xs: Issue[], at: PropertyKey[] = []): Issue[] => xs.flatMap((x) => x.code === "invalid_union"
    ? flat(x.errors.flat(), [...at, ...x.path])
    : x.code === "invalid_key" ? flat(x.issues as Issue[], [...at, ...x.path]) : [{ ...x, path: [...at, ...x.path] }]);
  const issues = flat(e.issues).filter((x) => x.path[0] === root);
  // a reason written for a person first; else an empty or out-of-list value still names its field (otherwise nothing on
  // screen says what is missing)
  const i = issues.find((x) => x.code === "custom" || (x.code === "invalid_format" && !x.message.startsWith("Invalid")))
    ?? issues.find((x) => (x.code === "too_small" && x.origin === "string") || x.code === "invalid_value");
  if (!i) return null;
  const plain = i.code === "too_small" ? "Required" : i.code === "invalid_value" ? `Pick one of ${i.values.map(String).join(", ")}` : i.message;
  const why = plain.charAt(0).toUpperCase() + plain.slice(1);
  const end = /[.?]$/.test(why) ? "" : ".";
  return place ? `${place(i.path.slice(1))}: ${why}${end}` : `Check ${i.path.slice(1).join(".")}: ${why}${end}`;
}
