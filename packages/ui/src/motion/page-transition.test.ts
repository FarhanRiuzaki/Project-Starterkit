// @vitest-environment happy-dom
import { act, createElement as h, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageTransition, useHoldShape } from "./page-transition";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

/** A route loading shape leaving as its page arrives: it hands itself to PageTransition with the time it may go. */
function Leaving({ until }: { until: number }) {
  const hold = useHoldShape();
  useEffect(() => hold(h("p", null, "shape"), until), [hold, until]);
  return h("p", null, "page");
}
async function render(until: number) {
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  await act(async () => root!.render(h(PageTransition, null, h(Leaving, { until }))));
  return { held: el.querySelector<HTMLElement>("[data-held]"), page: el.querySelector<HTMLElement>("[data-page]")! };
}

describe("PageTransition hands a route loading shape over to its page", () => {
  it("holds a shape whose minimum isn't over above the hidden page", async () => {
    const { held, page } = await render(performance.now() + 10_000);
    expect(held?.textContent).toBe("shape");
    expect(page.className).toContain("invisible");
  });

  it("crossfades a shape whose minimum is over: it fades out over the page fading in, never a cut", async () => {
    const { held, page } = await render(performance.now() - 1);
    expect(held?.textContent).toBe("shape");
    expect(held?.className).toContain("animate-reveal-out");
    expect(page.className).toContain("animate-reveal-in");
    expect(page.className).not.toContain("invisible");
  });

  it("lays the shape over the page without taking space, so the page stands where it ends and nothing moves", async () => {
    const { held } = await render(performance.now() + 10_000);
    expect(held?.className).toMatch(/\babsolute\b/);
    expect(held?.parentElement?.className).toMatch(/\brelative\b/);
  });
});
