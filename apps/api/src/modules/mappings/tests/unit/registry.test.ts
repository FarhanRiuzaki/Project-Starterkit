import { expect, it } from "bun:test";
import { mappingSourceFor, registerMappingSources, type MappingSourceProvider } from "../../registry";

it("resolves exactly the registered version and refuses a second definition under the same identity", () => {
  const source: MappingSourceProvider = {
    key: "fixture.unit", version: 1, label: "Fixture", fields: [],
    authorize: async () => true, sample: async () => ({})
  };
  registerMappingSources([source, source]);
  expect(mappingSourceFor(source.key, 1)).toBe(source);
  expect(mappingSourceFor(source.key, 2)).toBeUndefined();
  expect(() => registerMappingSources([{ ...source, label: "Other" }])).toThrow("Conflicting");
});
