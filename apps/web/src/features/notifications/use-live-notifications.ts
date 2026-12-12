"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { INTEGRATIONS_KEY, MAPPINGS_KEY, REPORTS_KEY, NOTIFICATIONS_KEY } from "@/lib/shared/queries";
import { connectNotificationUpdates } from "./live-connection";

export function useLiveNotifications(enabled: boolean): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return connectNotificationUpdates(() => {
      for (const queryKey of [NOTIFICATIONS_KEY, REPORTS_KEY, MAPPINGS_KEY]) void qc.invalidateQueries({ queryKey });
      void qc.invalidateQueries({ queryKey: INTEGRATIONS_KEY, predicate: ({ queryKey }) => {
        const kind = queryKey[1];
        return kind === "call" || (typeof kind === "string" && kind.startsWith("/api/integrations/calls"));
      } });
    });
  }, [enabled, qc]);
}
