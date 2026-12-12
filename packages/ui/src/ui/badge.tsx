import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/cn";
import { BadgeLabel } from "../motion/badge-label";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";
export type BadgeVariant = "soft" | "outline" | "solid";
export type BadgeSize = "sm" | "md" | "lg";
const TONE: Record<BadgeTone, Record<BadgeVariant, string>> = {
  neutral: { soft: "bg-tray text-fg-2", outline: "bg-card text-fg-2 ring-1 ring-inset ring-line", solid: "bg-action text-action-fg" },
  accent: { soft: "bg-progress-soft text-progress-ink", outline: "bg-card text-progress-ink ring-1 ring-inset ring-progress-mark/40", solid: "bg-progress-ink text-card" },
  success: { soft: "bg-healthy-soft text-healthy-ink", outline: "bg-card text-healthy-ink ring-1 ring-inset ring-healthy-mark/40", solid: "bg-healthy-ink text-card" },
  warning: { soft: "bg-degraded-soft text-degraded-ink", outline: "bg-card text-degraded-ink ring-1 ring-inset ring-degraded-mark/40", solid: "bg-degraded-ink text-card" },
  danger: { soft: "bg-down-soft text-down-ink", outline: "bg-card text-down-ink ring-1 ring-inset ring-down-mark/40", solid: "bg-down-ink text-card" },
};
const SIZE = { sm: "h-4.5 gap-1 px-1.5", md: "h-5 gap-1 px-2", lg: "h-6 gap-1.5 px-2.5" };
export const badgeStyles = ({ tone = "neutral", variant = "soft", size = "md" }: { tone?: BadgeTone; variant?: BadgeVariant; size?: BadgeSize } = {}) =>
  cn("inline-flex shrink-0 items-center justify-center rounded-full text-label font-medium whitespace-nowrap transition-[background-color,color,box-shadow] duration-(--dur-fast)", SIZE[size], TONE[tone][variant]);

/** Shared full-pill badge. Domain statuses still enter through StatusChip's branded meaning map. */
export function Badge({ tone = "neutral", variant = "soft", size = "md", dot, icon, live, children, className, ...props }:
  ComponentProps<"span"> & { tone?: BadgeTone; variant?: BadgeVariant; size?: BadgeSize; dot?: boolean; icon?: ReactNode; live?: boolean }) {
  return <span data-slot="badge" {...props} className={cn(badgeStyles({ tone, variant, size }), className)}>
    {icon ? <span aria-hidden="true" className="grid shrink-0 place-items-center [&_svg]:size-3">{icon}</span>
      : dot ? <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" /> : null}
    <BadgeLabel live={live}>{children}</BadgeLabel>
  </span>;
}
