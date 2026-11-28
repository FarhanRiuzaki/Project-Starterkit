// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { arrivalTarget, mayMove } from "./arrival-focus";

describe("arrivalTarget", () => {
  it("is the live page's h1, never the leaving page, a held shape or anything outside the content", () => {
    document.body.innerHTML = `
      <div data-frozen-holder><h1 id="copy">Old</h1></div>
      <main id="content">
        <div inert aria-hidden="true"><h1 id="leaving">Old</h1></div>
        <div data-held><h1 id="held">Shape</h1></div>
        <div data-page><h1 id="live" tabindex="-1">Users</h1></div>
      </main>`;
    expect(arrivalTarget()?.id).toBe("live");
  });

  it("is null while the new page has no heading yet (a route loading shape)", () => {
    document.body.innerHTML = `<main id="content"><div role="status" aria-label="Loading page"></div></main>`;
    expect(arrivalTarget()).toBeNull();
  });
});

describe("mayMove", () => {
  it("moves from the body, from what started the navigation and from inside the leaving page", () => {
    document.body.innerHTML = `<a id="link"></a><input id="field"><div inert><button id="old"></button></div>`;
    const link = document.getElementById("link");
    expect(mayMove(document.body, link)).toBe(true);
    expect(mayMove(link, link)).toBe(true);
    expect(mayMove(document.getElementById("old"), link)).toBe(true);
  });

  it("leaves focus the user or the page put somewhere else meanwhile", () => {
    document.body.innerHTML = `<a id="link"></a><input id="field">`;
    expect(mayMove(document.getElementById("field"), document.getElementById("link"))).toBe(false);
  });
});
