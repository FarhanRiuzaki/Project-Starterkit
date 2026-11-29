"use client";

import { type ComponentProps, useId, useLayoutEffect, useRef } from "react";
import { cn } from "../lib/cn";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

/**
 * A button that is off because a rule or a missing permission blocks it: it stays focusable (aria-disabled), does
 * nothing, and the reason is its description and tooltip. A touch screen has no hover: under a coarse pointer the
 * reason is a visible caption below the button (CSS only; with a fine pointer the wrapper is `display: contents`, so
 * the layout is the same as a bare button). `caption={false}` for dense rows (table row actions) that show the same
 * reason elsewhere on touch; the reason then stays screen-reader only there.
 * `onBlockedPress` runs on a press while blocked (show where the problem is); the action itself never runs then.
 * A `disabled` passed with a reason is ignored (aria-disabled instead), so keyboard and mouse still reach the reason.
 * `className` stays on the button, blocked or not. Under a coarse pointer the button and its caption are one box:
 * `wrapClassName` places that box where the button alone would sit (`w-full` beside a full-width button, `ml-auto
 * items-end` for a button pushed right); with a fine pointer the wrapper has no box, so it changes nothing there.
 * A reason that comes or goes renders a new button (bare, or inside the wrapper): when the old one had focus (a form's
 * submit after its save made it unchanged again), the new one takes it, so focus never falls to the body (WCAG 2.4.3).
 */
export function BlockedButton({ reason, caption = true, children, onClick, onBlockedPress, className, wrapClassName, disabled, ref, onFocus, onBlur, ...props }: ComponentProps<typeof Button> & { reason: string | null; caption?: boolean; wrapClassName?: string; onBlockedPress?: () => void }) {
  const id = useId();
  const own = useRef<HTMLButtonElement | null>(null);
  const focused = useRef(false);
  const blocked = !!reason;
  useLayoutEffect(() => {
    if (focused.current && (!document.activeElement || document.activeElement === document.body)) own.current?.focus();
  }, [blocked]);
  const keep = {
    ref: (el: HTMLButtonElement | null) => { own.current = el; if (typeof ref === "function") ref(el); else if (ref) ref.current = el; },
    onFocus: (e: React.FocusEvent<HTMLButtonElement>) => { focused.current = true; onFocus?.(e); },
    // a button taken out of the page with focus may report a blur: only one that is still there lost focus for real
    onBlur: (e: React.FocusEvent<HTMLButtonElement>) => { const el = e.currentTarget; queueMicrotask(() => { if (el.isConnected) focused.current = false; }); onBlur?.(e); },
  };
  if (!reason) return <Button onClick={onClick} className={className} disabled={disabled} {...props} {...keep}>{children}</Button>;
  // with a reason, a native `disabled` is ignored: it would take the button out of focus and hover, and the reason with it
  return (
    // Only `display` changes with the pointer; the flex classes act once the wrapper is a box (coarse).
    <span className={cn("contents flex-col items-start gap-1 pointer-coarse:inline-flex", wrapClassName)} data-slot="blocked-button">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button {...props} {...keep} aria-disabled="true" aria-describedby={id} onClick={(e) => { e.preventDefault(); onBlockedPress?.(); }} className={cn("aria-disabled:cursor-default aria-disabled:opacity-50", className)}>{children}</Button>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
      <span id={id} className={caption ? "sr-only max-w-64 text-caption text-pretty text-fg-3 pointer-coarse:not-sr-only" : "sr-only"}>{reason}</span>
    </span>
  );
}
