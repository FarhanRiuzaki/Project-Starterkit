"use client";

import { createContext, type ReactNode } from "react";

export const ToolbarExtras = createContext<ReactNode>(null);

/** Application-owned scoped controls; importing this provider does not load the table implementation. */
export function ToolbarProvider({ children, extras }: { children: ReactNode; extras: ReactNode }) {
  return <ToolbarExtras.Provider value={extras}>{children}</ToolbarExtras.Provider>;
}
