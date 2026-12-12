"use client";

import { type KeyboardEvent, type ReactNode } from "react";

/** The DS Forms Filter Menu composition, adapted to the application's server-backed controls and tokens.
 * Keep affect/filter-menu vendored: this shell also supports option searches, facets, retry and selection limits. */
export function FilterMenuFrame({ header, children }: {
  header: ReactNode; children: ReactNode;
}) {
  return <div data-slot="filter-menu" className="flex min-h-0 flex-col gap-2">
    <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-line bg-card shadow-xs">
      {header}
      <div data-slot="filter-panel-body" className="scroll-quiet grid min-h-0 content-start gap-1 overflow-y-auto overscroll-contain px-3 pb-3 max-md:pb-safe" onKeyDown={filterMenuKeys}>
        {children}
      </div>
    </div>
    <div aria-hidden="true" className="flex shrink-0 flex-wrap justify-between gap-2 px-3 pb-1 text-caption text-fg-2 pointer-coarse:hidden">
      <span><kbd className="rounded-xs border border-line bg-card px-1 shadow-xs">↑ ↓</kbd> Navigate</span>
      <span><kbd className="rounded-xs border border-line bg-card px-1 shadow-xs">Enter</kbd> Select</span>
    </div>
  </div>;
}

/** Supplemental arrow navigation; Tab and native text-editing keys retain their normal behavior. */
function filterMenuKeys(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target as HTMLElement;
  if (!target.matches('[data-filter-group-trigger], [data-slot="checkbox"]')) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-filter-group-trigger], [data-slot="checkbox"]')]
    .filter(row => !row.closest('[inert], [aria-hidden="true"]'));
  const index = rows.indexOf(target);
  if (index < 0) return;
  let next: HTMLElement | undefined;
  if (event.key === "ArrowDown") next = rows[Math.min(index + 1, rows.length - 1)];
  else if (event.key === "ArrowUp") next = rows[Math.max(index - 1, 0)];
  else if (event.key === "Home") next = rows[0];
  else if (event.key === "End") next = rows.at(-1);
  else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const head = target.closest('[data-slot="filter-group"]')?.querySelector<HTMLButtonElement>("[data-filter-group-trigger]");
    if (!head) return;
    event.preventDefault();
    if ((event.key === "ArrowRight") !== (head.getAttribute("aria-expanded") === "true")) head.click();
    if (event.key === "ArrowLeft") head.focus();
    return;
  }
  if (next) { event.preventDefault(); next.focus(); }
}
