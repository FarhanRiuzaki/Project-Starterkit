// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { focusHeadingIfLost } from "./focus-fallback";

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
afterEach(() => { document.body.innerHTML = ""; });

function page() {
  document.body.innerHTML = '<h2>Active sessions</h2><table><tr><td><button id="menu">Actions</button></td></tr></table><button id="other">Other</button>';
  return { h2: document.querySelector("h2")!, menu: document.getElementById("menu")!, other: document.getElementById("other")! };
}

it("focus on the body after the dialog closes goes to the section's heading", async () => {
  const { h2 } = page();
  focusHeadingIfLost("Active sessions")();
  await frame();
  expect(document.activeElement).toBe(h2);
});

it("focus back on the row's menu button follows it: when the row goes later, the heading takes focus", async () => {
  const { h2, menu } = page();
  menu.focus();
  focusHeadingIfLost("Active sessions")();
  await frame();
  expect(document.activeElement).toBe(menu);
  document.querySelector("table")!.remove(); // the refetch empties the section
  await settle();
  expect(document.activeElement).toBe(h2);
});

it("leaves focus alone once the user moved it elsewhere", async () => {
  const { menu, other } = page();
  menu.focus();
  focusHeadingIfLost("Active sessions")();
  await frame();
  other.focus();
  document.querySelector("table")!.remove();
  await settle();
  expect(document.activeElement).toBe(other);
});
