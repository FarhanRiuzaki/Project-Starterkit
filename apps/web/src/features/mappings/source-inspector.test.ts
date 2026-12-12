import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { MappingSpec, MappingTarget, ValueSource } from "@starterkit/shared/contracts/mappings";
import { NumericDraftContext, SourceInspector } from "./source-inspector";

const target: MappingTarget = {
  path: "toString",
  type: "numeric",
  mode: "mapped",
  required: true,
  nullable: false,
  masked: false,
};
const field = { kind: "field" as const, key: "value", transforms: [{ kind: "default" as const, value: 7 }] };
const lookup = { kind: "lookup" as const, table: "codes", key: { kind: "constant" as const, value: 7 }, fallback: 7 };
const specimens: [ValueSource, (string | number)[]][] = [
  [{ kind: "constant", value: 7 }, ["toString", "constant"]],
  [field, ["toString", "field", "transforms", 0]],
  [{ kind: "template", tokens: [field] }, ["toString", "tokens", 0, "transforms", 0]],
  [lookup, ["toString", "lookupKey"]],
  [{ ...lookup, key: field }, ["toString", "lookupKey", "transforms", 0]],
  [lookup, ["table", "codes", 0, "key"]],
  [lookup, ["table", "codes", 0, "value"]],
  [lookup, ["toString", "fallback"]],
];
it.each(specimens)("preserves each unfinished scalar at its own logical location after remount", (value, path) => {
  const spec: MappingSpec = {
    schemaVersion: 1,
    source: { key: "example", version: 1 },
    operation: { bindingId: "binding", operationKey: "send", connectorVersionId: "version", schemaHash: "hash" },
    fields: { [target.path]: value },
    lookups: [{ name: "codes", rows: [{ key: 7, value: 7 }] }],
  };
  const fields = [{ key: "value", label: "Value", type: "number" as const, sensitive: false }];
  const html = renderToStaticMarkup(
    createElement(
      NumericDraftContext.Provider,
      { value: { invalid: new Map([[JSON.stringify(path), "-"]]), update: () => {} } },
      createElement(SourceInspector, { spec, target, fields, change: () => {} }),
    ),
  );
  expect(html.match(/value="-"/g)).toHaveLength(1);
  expect(html).toContain("Enter a finite number.");
});
