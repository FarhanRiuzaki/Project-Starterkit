import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { REPORT_LIMITS } from "@starterkit/shared/reports";
import { ReportParameters } from "@starterkit/shared/contracts/reports";
import { defaultReportSpec } from "@starterkit/shared/report-spec";
import { ParameterFields, parseParameters, reportParameters } from "./parameters";

describe("report parameter entry", () => {
  it("renders both recovery fields for invalid objects and arrays without coercing their contents", () => {
    const base = defaultReportSpec({ key: "spaces.members", version: 1 });
    const spec = { ...base, sections: { ...base.sections, title: "{param.region}" } };
    for (const region of [{ toString: null }, [{ toString: null }], {}]) {
      const raw = JSON.stringify({ region });
      const html = renderToStaticMarkup(createElement(ParameterFields, { spec, raw, onChange: () => {} }));
      expect(html).toContain(">region</label>");
      expect(html).toContain("Parameter JSON");
      expect(html).toContain("Enter a scalar value.");
    }
  });

  it("ignores hidden parameter text when the current spec has no tokens", () => {
    const spec = defaultReportSpec({ key: "spaces.members", version: 1 });
    expect(reportParameters(spec, "{")).toEqual({});
    const withToken = { ...spec, sections: { ...spec.sections, title: "{param.region}" } };
    expect(() => reportParameters(withToken, "{")).toThrow(SyntaxError);
    expect(reportParameters({ ...withToken, sectionVisibility: { title: false } }, "{")).toEqual({});
    expect(() => reportParameters({ ...withToken, sectionVisibility: { title: true } }, "{")).toThrow(SyntaxError);
  });

  it("collects tokens from visible fixed-text header rows", () => {
    const base = defaultReportSpec({ key: "spaces.members", version: 1 });
    const spec = { ...base, headerRows: [{ label: "Period", value: { kind: "text" as const, text: "{param.period}" } }] };
    expect(reportParameters(spec, '{"period":3}')).toEqual({ period: 3 });
    expect(reportParameters({ ...spec, sectionVisibility: { header: false } }, "{")).toEqual({});
  });

  it("accepts the same scalar types, field names and lengths as the API", () => {
    const inputs = [
      '{"toString":"West","constructor":"Builder","period":42,"flag":true,"unassigned":null}',
      '{"__proto__":"ignored","region":"West"}',
      '{"__proto__":{"nested":true},"constructor":7,"toString":"East"}',
      '{"a":1e399}', '{"a":[]}', '[]', 'null', '{"bad-key":"x"}',
      JSON.stringify({ title: "a".repeat(REPORT_LIMITS.resultLength) }),
      JSON.stringify({ title: "a".repeat(REPORT_LIMITS.resultLength + 1) }),
    ];
    for (const raw of inputs) {
      const expected = ReportParameters.safeParse(JSON.parse(raw));
      if (expected.success) {
        const actual = parseParameters(raw);
        expect(actual).toEqual(expected.data);
        expect(Object.hasOwn(actual, "__proto__")).toBe(false);
      }
      else expect(() => parseParameters(raw)).toThrow(SyntaxError);
    }
  });
});
