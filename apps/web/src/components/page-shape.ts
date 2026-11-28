import type { Section } from "./route-skeleton";

/**
 * Loading shapes learned from the pages themselves. `loading.tsx` lists a route's sections with heights at the 1440 px
 * reference and the demo data; the page actually drawn can differ (other data, another width, a component changed).
 * While a page is on screen its sections are measured (`RecordPageShape`), and the next loading shape for the same
 * address at the same viewport width takes those heights, so the shape and the page line up at every width. A first
 * visit, another width or a page whose sections don't pair with the shape's keeps the reference heights.
 * In memory for this tab only: a document load starts from the reference again, as the server renders it.
 */
const learned = new Map<string, { width: number; heights: number[] }>();

/** One shape per address: the page size, filters and sort change a list's height. */
export const shapeKey = (pathname: string, search: string): string => (search ? `${pathname}?${search}` : pathname);

export function learnShape(key: string, width: number, heights: number[]): void {
  learned.set(key, { width, heights });
}

export function learnedHeights(key: string, width: number): readonly number[] | null {
  const l = learned.get(key);
  return l && l.width === width ? l.heights : null;
}

/** The sections a shape draws, with the learned heights when there is one per section; else as listed. */
export function fitSections(sections: readonly Section[], heights: readonly number[] | null): readonly Section[] {
  if (!heights || heights.length !== sections.length) return sections;
  return sections.map((s, i): Section => {
    const h = Math.round(heights[i]!);
    switch (s.kind) {
      case "header":
      case "bar":
      case "kpi":
        return { ...s, h };
      case "panels":
        return { ...s, panels: s.panels.map(([span]) => [span, h] as const) };
      case "table":
        return { ...s, h };
    }
  });
}

/** The sections of a page's box (`[data-page]`): the first element down from it with more than one child, its drawn children. */
export function pageSections(page: Element): HTMLElement[] {
  let root: Element = page;
  while (root.children.length === 1) root = root.children[0]!;
  return [...root.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.getBoundingClientRect().height >= 2);
}
