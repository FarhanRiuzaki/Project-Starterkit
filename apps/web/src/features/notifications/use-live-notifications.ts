"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NOTIFICATIONS_KEY } from "@/lib/shared/queries";
import { connectNotificationUpdates } from "./live-connection";

export function useLiveNotifications(enabled: boolean): void {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return connectNotificationUpdates(() => { void qc.invalidateQueries({ queryKey: NOTIFICATIONS_KEY }); });
  }, [enabled, qc]);
}
