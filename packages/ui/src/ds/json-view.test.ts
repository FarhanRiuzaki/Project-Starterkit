import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { JsonView } from "./json-view";
it("renders code as escaped text using existing semantic code colours", () => {
  const html = renderToStaticMarkup(createElement(JsonView, { code: JSON.stringify({ name: '<script>alert("x")</script>', count: 2 }), label: "After JSON" }));
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).toContain("text-code-keyword");
  expect(html).toContain("text-code-number");
  expect(html).toContain('aria-label="After JSON"');
});
