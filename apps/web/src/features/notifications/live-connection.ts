/** One bounded connection per mounted shell. The durable inbox, not SSE frames, is the source of truth. */
export function connectNotificationUpdates(refresh: () => void): () => void {
  let source: EventSource | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0, stopped = false;
  const active = () => !stopped && document.visibilityState !== "hidden" && navigator.onLine;
  function resync() {
    // Coalesce a delivery burst into one fresh, permission-checked inbox read.
    if (refreshTimer !== undefined) return;
    refreshTimer = setTimeout(() => { refreshTimer = undefined; if (!stopped) refresh(); }, 50);
  }
  function disconnect() {
    source?.close(); source = undefined;
    clearTimeout(retry); retry = undefined;
  }
  function connect() {
    if (!active() || source) return;
    const current = new EventSource("/api/notifications/stream");
    source = current;
    current.addEventListener("sync", () => { failures = 0; resync(); });
    current.addEventListener("session-ended", () => { disconnect(); resync(); });
    current.onerror = () => {
      if (source !== current) return;
      disconnect();
      // This normal API read also handles an expired session when EventSource hides the HTTP status.
      resync();
      if (active()) retry = setTimeout(connect, Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5)) + Math.random() * 500);
    };
  }
  function resume() { disconnect(); if (active()) { failures = 0; connect(); } }
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("online", resume);
  window.addEventListener("offline", resume);
  connect();
  return () => {
    stopped = true; disconnect(); clearTimeout(refreshTimer);
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("online", resume);
    window.removeEventListener("offline", resume);
  };
}
