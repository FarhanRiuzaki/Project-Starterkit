import { expect, it } from "bun:test";
import { callEvidence } from "../../evidence";

it("preserves declared request paths even when a private value matches a field name", () => {
  const projection = callEvidence({ person: { name: "person" }, serial: "00054321", flag: "true" }, [], ["person.name", "serial", "flag"]);
  expect(projection.request).toEqual({ person: { name: "••••" }, serial: "••••", flag: "••••" });
  expect(projection.response({ person: { unexpected: "hidden" }, serialNumber: 54321, flag: true })).toEqual({ serialNumber: "••••", flag: "••••" });
});

it("withholds an arbitrary response when a declared private scalar contains an unexpected object", () => {
  const projection = callEvidence({ input: { name: "private" } }, [], ["input"]);
  expect(projection.request).toEqual({ input: "••••" });
  expect(projection.response({ other: "private" })).toBeNull();
});
