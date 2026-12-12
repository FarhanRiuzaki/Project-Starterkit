"use client";

import { type ReactNode, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { ChevronDownIcon, RefreshIcon } from "../ui/icons";
import { cn } from "../lib/cn";
import { formatNumber } from "../lib/format";
import { FILTER_SELECTION_MAX, selectionState, selectionValues } from "../lib/filter-selection";
import { FilterFocusId, FilterGroups, type FilterChecksProps } from "./filter-group";
import { Checkbox } from "./checkbox";
import { Input } from "../ui/input";
import { CountBadge } from "./badges";

export function FilterGroupContent({ label, value, children, forceOpen = false, count = 0, total }: { label: string; value: string; children: ReactNode; forceOpen?: boolean; count?: number; total?: number }) {
  const groups = useContext(FilterGroups);
  const prefix = useContext(FilterFocusId);
  const generated = useId();
  const id = `${prefix || generated}-group-${encodeURIComponent(label)}`;
  if (!groups) return children;
  const open = forceOpen || !groups.collapsed[label];
  return <div data-slot="filter-group" className="min-w-0">
    <Button id={id} type="button" variant="ghost" data-filter-group-trigger aria-label={label} title={!open && value ? `${label}: ${value}` : label}
      className="h-auto min-h-9 w-full justify-start gap-2 whitespace-normal rounded-md px-2 text-left font-medium pointer-coarse:min-h-11"
      aria-expanded={open} aria-controls={`${id}-body`} aria-describedby={count > 0 ? `${id}-count` : undefined} onClick={() => groups.toggle(label)}>
      <Icon icon={ChevronDownIcon} className={cn("size-4 shrink-0 text-fg-2 transition-transform duration-(--dur-enter) motion-reduce:transition-none", !open && "-rotate-90")} />
      <span className="min-w-0 break-words">{label}</span>
      {total !== undefined && <span aria-hidden="true" className="text-caption font-normal text-fg-3 tabular">{formatNumber(total)}</span>}
      {count > 0 && <><CountBadge className="ml-auto bg-action text-action-fg">{count}</CountBadge><span id={`${id}-count`} className="sr-only">{count} selected</span></>}
    </Button>
    <div id={`${id}-body`} role="group" aria-label={label} aria-hidden={!open || undefined} inert={!open}
      className={cn("grid transition-[grid-template-rows] duration-(--dur-slow) ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
      <div className={cn("min-h-0 overflow-hidden transition-opacity duration-(--dur-enter) motion-reduce:transition-none", open ? "opacity-100" : "invisible opacity-0")}>
        <div className="px-2 pt-1 pb-2">{children}</div>
      </div>
    </div>
  </div>;
}

export function FilterChecksContent({ label, value, options, onChange, search }: FilterChecksProps) {
  const prefix = useContext(FilterFocusId);
  const selected = selectionValues(value);
  const selectedRef = useRef(selected);
  useLayoutEffect(() => { selectedRef.current = selected; }, [value]); // eslint-disable-line react-hooks/exhaustive-deps -- canonical selection state owns this snapshot
  const [term, setTerm] = useState("");
  const [all, setAll] = useState(false);
  const query = search?.value ?? term;
  const available = options.filter(option => option.value !== "");
  const shown = search ? available : available.filter(option => option.label.toLowerCase().includes(query.toLowerCase()));
  const visible = all || search || query ? shown : shown.slice(0, 6);
  const missing = selected.filter(item => !available.some(option => option.value === item)).map(item => ({ value: item, label: item }));
  const choices = [...missing, ...visible];
  const summary = selected.map(item => available.find(option => option.value === item)?.label ?? item).join(", ");
  const limit = selected.length >= FILTER_SELECTION_MAX;
  return <FilterGroupContent label={label} count={selected.length} total={available.length} value={summary} forceOpen={!!search?.error}>
    <div className="grid min-w-0 gap-1">
      {(search || available.length > 6) && <label className="grid gap-1.5 text-label text-fg-2">
        <span className="sr-only">Search {label.toLowerCase()} options</span>
        <Input id={`${prefix}-${label}-options-search`} aria-label={`Search ${label.toLowerCase()} options`} value={query} placeholder={`Search ${label.toLowerCase()} options`}
          onChange={e => { if (search) search.onChange(e.target.value); else setTerm(e.target.value); }} />
      </label>}
      {search?.loading && <p role="status" className="text-body-sm text-fg-2">Loading options…</p>}
      {search?.error && <div className="grid gap-2"><p role="alert" className="text-body-sm text-down-ink">Couldn&apos;t load options. Your selections are kept.</p><Button type="button" variant="secondary" onClick={search.onRetry}><Icon icon={RefreshIcon} />Retry options</Button></div>}
      {choices.map(option => {
        const checked = selected.includes(option.value);
        // the list's rows with this value (its facet), when the screen passes them
        const count = (option as { count?: number }).count;
        const id = `${prefix}-${encodeURIComponent(label)}-${encodeURIComponent(option.value)}`;
        return <label key={option.value} htmlFor={id} data-filter-commit className="flex min-h-9 cursor-pointer items-center gap-3 rounded-md px-2 text-body-sm transition-colors duration-(--dur-fast) hover:bg-tray focus-within:bg-tray pointer-coarse:min-h-11">
          <Checkbox id={id} label={option.label} checked={checked} reason={!checked && limit ? `Choose up to ${FILTER_SELECTION_MAX} selections. Remove one to add another.` : undefined}
            onToggle={() => {
              const before = selectedRef.current;
              const wasChecked = before.includes(option.value);
              if (!wasChecked && before.length >= FILTER_SELECTION_MAX) return;
              const next = wasChecked ? before.filter(item => item !== option.value) : [...before, option.value];
              selectedRef.current = next;
              onChange(selectionState(next));
            }} />
          <span className={cn("min-w-0 flex-1 break-words", count === 0 && !checked && "text-fg-3")}>{option.label}</span>
          {count !== undefined && <span className="shrink-0 text-caption text-fg-3 tabular">{formatNumber(count)}</span>}
        </label>;
      })}
      {!search?.loading && !search?.error && !choices.length && <p className="text-body-sm text-fg-2">No options match. Change the search.</p>}
      {limit && <p className="text-caption text-fg-2">Choose up to {FILTER_SELECTION_MAX} selections. Remove one to add another.</p>}
      {!search && !query && shown.length > 6 && <Button type="button" variant="link" size="sm" onClick={() => setAll(v => !v)}>{all ? "Show less" : "Show more"}</Button>}
      {search?.more && <Button type="button" variant="secondary" disabled={search.loading} onClick={search.onMore}>Load more options</Button>}
    </div>
  </FilterGroupContent>;
}
