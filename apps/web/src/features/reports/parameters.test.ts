import { describe, expect, it } from "vitest";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { ReportParameters } from "@starterkit/shared/contracts/reports";
import { parseParameters } from "./parameters";

describe("report parameter entry", () => {
  it("accepts the same scalar types, field names and lengths as the API", () => {
    const inputs = [
      '{"toString":"West","period":42,"flag":true,"unassigned":null}',
      '{"a":1e399}', '{"a":[]}', '[]', 'null', '{"bad-key":"x"}',
      JSON.stringify({ title: "a".repeat(REPORT_LIMITS.resultLength) }),
      JSON.stringify({ title: "a".repeat(REPORT_LIMITS.resultLength + 1) }),
    ];
    for (const raw of inputs) {
      const expected = ReportParameters.safeParse(JSON.parse(raw));
      if (expected.success) expect(parseParameters(raw)).toEqual(expected.data);
      else expect(() => parseParameters(raw)).toThrow(SyntaxError);
    }
  });
});
