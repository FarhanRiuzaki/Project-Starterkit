import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SampleSubject } from "./preview-panel";

it("a registered non-member provider accepts a bounded subject reference without reading the roster", () => {
  const html = renderToStaticMarkup(
    createElement(SampleSubject, { sourceKey: "records.case", space: "space", value: "", onChange: () => {} }),
  );
  expect(html).toContain("Subject reference");
  expect(html).toContain('maxLength="128"');
  expect(html).not.toContain("Sample member");
});
