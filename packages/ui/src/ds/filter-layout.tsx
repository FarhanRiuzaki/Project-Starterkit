"use client";

import { type ReactNode, Children, Fragment, isValidElement, createContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { FILTER_SEARCH_DEBOUNCE, selectionState, selectionValues } from "../lib/filter-selection";
import { Button } from "../ui/button";
import { FilterChip } from "./badges";
import { FilterPanel } from "./filter-panel";
import { FilterFocusId, FilterGroups } from "./filter-group";
import { Input } from "../ui/input";
import { useDelayedFlag } from "../motion";
import { cn } from "../lib/cn";

export const FilterToolbarContext = createContext<ReactNode>(null);
export const FILTER_EXTERNAL_CHANGE = "filters:external-change";

/** One SSR anchor for the first surface, including a Notice before the result. */
export function FilterSurface({ children }: { children: ReactNode }) {
  return <div data-slot="filter-surface" className="relative grid min-w-0 gap-section md:has-[[data-filter-controls]]:pr-16 [&_[data-slot=filter-layout]]:md:static [&_[data-slot=filter-layout]]:md:pr-0">{children}</div>;
}

export type FilterField<K extends string = string> = { key: K; label: string; format?: (value: string) => string; multiple?: boolean };

/** Empty conditional arrays/fragments count as no controls, without mounting or inspecting a feature component. */
function hasControls(node: ReactNode): boolean {
  return Children.toArray(node).some(child => {
    if (isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment) return hasControls(child.props.children);
    return typeof child === "string" ? child.trim().length > 0 : true;
  });
}

/** Keep the render callback behind a component boundary, as with FilterResults; patch runs only in event handlers. */
function FilterControls<F extends Record<string, string>>({ render, values, onPatch, hasFields, children }: {
  render: (values: F, patch: (values: Partial<F>) => void) => ReactNode; values: F; onPatch: (values: Partial<F>) => void;
  hasFields: boolean; children: (parts: { controls: ReactNode; hasFilters: boolean; open: boolean; setOpen: (open: boolean) => void }) => ReactNode;
}) {
  const controls = render(values, onPatch);
  const hasFilters = hasFields && hasControls(controls);
  const [open, setOpen] = useState(false);
  if (!hasFilters && open) setOpen(false);
  return children({ controls, hasFilters, open: hasFilters && open, setOpen });
}

function FilterResults({ render, summary, isOpen, flush }: { render: (parts: { summary: ReactNode; isOpen: boolean; flush: () => void }) => ReactNode; summary: ReactNode; isOpen: boolean; flush: () => void }) {
  return render({ summary, isOpen, flush });
}

/** URL-owned live filtering. JSON is internal string state only; public requests and views retain repeated values. */
export function FilterLayout<F extends Record<string, string>>({ values, defaults, fields, onApply, filters, search, children, busy = false, description = "Narrow this list to the results you need." }: {
  values: F; defaults: F; fields: readonly FilterField<keyof F & string>[];
  onApply: (values: F, options: { history: "push" | "replace" }) => void;
  filters: (values: F, patch: (values: Partial<F>) => void) => ReactNode;
  search?: { key: keyof F & string; label: string; placeholder: string; maxLength?: number };
  children: (parts: { summary: ReactNode; isOpen: boolean; flush: () => void }) => ReactNode; busy?: boolean; description?: string;
}) {
  const prefix = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const phoneSearchInput = useRef<HTMLInputElement>(null);
  const searchFocused = useRef(false);
  const focusSearch = () => {
    const input = phoneSearchInput.current?.getClientRects().length ? phoneSearchInput.current : searchInput.current;
    input?.focus();
  };
  useLayoutEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const resize = () => {
      if (searchFocused.current) focusSearch();
    };
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const [results, setResults] = useState<HTMLDivElement | null>(null);
  const signature = JSON.stringify(values);
  const [current, setCurrent] = useState(values);
  const latest = useRef(values);
  const applied = useRef(values);
  const own = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const multiple = (key: string) => fields.some(field => field.key === key && field.multiple);
  const cancel = () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; };
  useLayoutEffect(() => {
    applied.current = values;
    if (own.current === signature) { own.current = null; return; }
    own.current = null; cancel(); latest.current = values; setCurrent(values);
  }, [signature]); // eslint-disable-line react-hooks/exhaustive-deps -- the canonical signature covers all applied values
  useEffect(() => {
    const external = () => { cancel(); latest.current = applied.current; setCurrent(applied.current); };
    const back = () => {
      cancel(); own.current = null;
      const params = new URLSearchParams(window.location.search);
      const next = { ...defaults };
      for (const { key } of fields) next[key] = (multiple(key) ? selectionState(params.getAll(key).filter(value => value !== "")) : params.get(key) ?? defaults[key]) as F[typeof key];
      applied.current = next; latest.current = next; setCurrent(next);
    };
    window.addEventListener("popstate", back);
    window.addEventListener(FILTER_EXTERNAL_CHANGE, external);
    return () => { cancel(); window.removeEventListener("popstate", back); window.removeEventListener(FILTER_EXTERNAL_CHANGE, external); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- field/default definitions are immutable for a mounted list

  const commit = (next: F, history: "push" | "replace") => {
    cancel();
    const clean = Object.fromEntries(Object.entries(next).map(([key, value]) => [key, multiple(key) ? selectionState(selectionValues(value)) : value.trim()])) as F;
    latest.current = clean; setCurrent(clean);
    if (JSON.stringify(clean) === JSON.stringify(applied.current)) return;
    own.current = JSON.stringify(clean); applied.current = clean;
    onApply(clean, { history });
  };
  const flush = () => commit(latest.current, "replace");
  const patch = (next: Partial<F>) => {
    cancel();
    const merged = { ...latest.current, ...next };
    latest.current = merged; setCurrent(merged);
    if (Object.keys(next).some(multiple)) commit(merged, "push");
    else timer.current = setTimeout(() => commit(latest.current, "replace"), FILTER_SEARCH_DEBOUNCE);
  };
  const clear = () => {
    if (document.activeElement?.closest('[data-slot="filter-active-summary"]')) focusSearch();
    cancel(); latest.current = defaults; setCurrent(defaults); commit(defaults, "push");
  };
  const active = fields.flatMap(({ key, label, format }) => {
    const selections = multiple(key) ? selectionValues(values[key] ?? "") : values[key] !== defaults[key] && values[key]?.trim() ? [values[key]] : [];
    return selections.map(value => ({ key, value, text: `${label}: ${format ? format(value) : value}` }));
  });
  const canClear = fields.some(({ key }) => current[key] !== defaults[key]) || active.length > 0;
  const summary = active.length > 0 && <div data-slot="filter-active-summary" className="flex flex-wrap items-center gap-2 border-b border-line bg-card px-3 py-2">
    <span className="text-label text-fg-2">Active filters</span>
    {active.map(({ key, value, text }) => <FilterChip key={`${key}:${value}`} monospace={false} removeLabel={`Remove filter ${text}`} onRemove={() => {
      focusSearch();
      const next = { ...applied.current, [key]: multiple(key) ? selectionState(selectionValues(applied.current[key] ?? "").filter(item => item !== value)) : defaults[key] };
      commit(next, "push");
    }}>{text}</FilterChip>)}
    <Button variant="ghost" size="sm" data-filter-clear onClick={clear}>Clear all</Button>
  </div>;
  // Pending in words as well as the table's busy line (a still frame of the line says little under reduced motion): the
  // status below announces it; this shows it on the search row, one line beside the field, so nothing moves. Delayed
  // like every busy cue (LOADING), so a fast answer shows nothing.
  const updating = useDelayedFlag(busy);
  const recordSearch = (phone: boolean) => search ? <div data-slot="record-search" className={phone ? "flex min-w-0 flex-1 items-center gap-2 md:hidden" : "flex min-w-0 flex-1 basis-52 items-center gap-2 max-md:hidden"}>
      <label htmlFor={`${prefix}-search${phone ? "-phone" : ""}`} className="shrink-0 text-body-sm text-fg-2">{search.label}</label>
      <Input ref={phone ? phoneSearchInput : searchInput} id={`${prefix}-search${phone ? "-phone" : ""}`} value={current[search.key]} placeholder={search.placeholder} maxLength={search.maxLength ?? 200}
        className="min-w-0 text-body-sm" onFocus={() => { searchFocused.current = true; }}
        onBlur={e => {
          if (!e.relatedTarget && !e.currentTarget.getClientRects().length) focusSearch();
          else searchFocused.current = false;
        }} onChange={e => patch({ [search.key]: e.target.value } as Partial<F>)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); flush(); } }} />
      {updating && <span aria-hidden="true" data-slot="results-updating" className="shrink-0 whitespace-nowrap text-caption text-fg-3">Updating results…</span>}
    </div> : null;
  return <FilterControls render={filters} values={current} onPatch={patch} hasFields={fields.some(field => field.key !== search?.key)}>
    {({ controls, hasFilters, open, setOpen }) => {
      const panel = hasFilters && <FilterPanel anchor={results} active={active.length} open={open} onOpenChange={next => { if (!next) flush(); setOpen(next); }} description={description}
        clear={clear} canClear={canClear} onSubmit={e => { e.preventDefault(); flush(); }}>{controls}</FilterPanel>;
      return <FilterFocusId.Provider value={prefix}><FilterGroups.Provider value={{ collapsed, toggle: label => setCollapsed(cur => ({ ...cur, [label]: !cur[label] })) }}>
    <div data-slot="filter-layout" data-filter-controls={hasFilters ? "" : undefined} className={cn("relative grid min-w-0", search ? "gap-1 md:gap-4" : "gap-4", hasFilters && "md:pr-16")}>
      {search ? <div data-slot="toolbar" className="flex min-w-0 items-center gap-2 md:contents">{recordSearch(true)}{panel}</div> : panel}
      <FilterToolbarContext.Provider value={recordSearch(false)}>
        <div ref={setResults} data-slot="filter-results" className="min-w-0"><FilterResults render={children} summary={summary} isOpen={hasFilters && open} flush={flush} /></div>
      </FilterToolbarContext.Provider>
      <span role="status" className="sr-only">{busy ? "Updating results…" : active.length ? `${active.length} filter${active.length === 1 ? "" : "s"} applied.` : "No filters applied."}</span>
    </div>
  </FilterGroups.Provider></FilterFocusId.Provider>;
    }}
  </FilterControls>;
}
