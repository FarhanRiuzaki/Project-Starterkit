"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { INTEGRATIONS_KEY, MAPPINGS_KEY, REPORTS_KEY } from "@/lib/shared/queries";
import { useState } from "react";

/** React Query for the signed-in app only (`app/(main)/layout.tsx`); the sign-in pages read no data. */
export function QueryProvider({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000, refetchOnWindowFocus: false } } });
      qc.setQueryDefaults(INTEGRATIONS_KEY, { refetchOnWindowFocus: "always" });
      qc.setQueryDefaults(MAPPINGS_KEY, { refetchOnWindowFocus: "always" });
      qc.setQueryDefaults(REPORTS_KEY, { refetchOnWindowFocus: "always" });
      return qc;
    },
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
