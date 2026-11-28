"use client";

import { createContext, type ReactNode, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import type { GuardedSpace } from "@/lib/shared/page-scope";
import { spaceDetail } from "@/lib/shared/queries";

const SpaceScope = createContext<GuardedSpace | null>(null);

/** The space layout supplies the name it already read and authorised; every page header below it shares it. */
export function SpaceScopeProvider({ space, children }: { space: GuardedSpace; children: ReactNode }) {
  // Observe the page's existing query for renames without issuing another read or seeding an incomplete DTO.
  const current = useQuery<GuardedSpace>({ queryKey: spaceDetail(space.id).key, enabled: false }).data ?? space;
  return <SpaceScope value={current}>{children}</SpaceScope>;
}

export const useSpaceScope = () => useContext(SpaceScope);
