"use client";

import { useId } from "react";
import { Checkbox } from "@starterkit/ui/ds";

type Option = { key: string; name: string; description?: string; reason?: string };

/** Keep keys outside the current search result, including roles that the current actor cannot change. */
export function toggleRole(value: readonly string[], { key, reason }: Option): string[] {
  if (reason) return [...value];
  return value.includes(key) ? value.filter((r) => r !== key) : [...value, key];
}

export function RoleChecklist({ legend, options, value, onChange }: {
  legend: string; options: readonly Option[]; value: readonly string[]; onChange: (roles: string[]) => void;
}) {
  const ids = useId();
  return (
    <fieldset className="grid min-w-0 gap-3">
      <legend className="sr-only">{legend}</legend>
      {options.map((option) => {
        const { key, name, description, reason } = option;
        const id = `${ids}-${key}`;
        return (
          <div key={key} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2">
            <Checkbox id={id} label={name} checked={value.includes(key)} reason={reason} onToggle={() => onChange(toggleRole(value, option))} />
            <label htmlFor={id} className={reason ? "grid gap-0.5 pt-1 text-fg-2" : "grid cursor-pointer gap-0.5 pt-1"}>
              <span className="break-words text-body">{name}</span>
              {description && <span className="break-words text-caption text-fg-3">{description}</span>}
            </label>
            {reason && <span aria-hidden="true" className="col-start-2 break-words text-caption text-fg-2">{reason}</span>}
          </div>
        );
      })}
    </fieldset>
  );
}
