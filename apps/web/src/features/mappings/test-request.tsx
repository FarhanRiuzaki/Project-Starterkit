"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ExecutionDto } from "@starterkit/shared/contracts/mappings";
import { Notice, Panel } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { api, errorText } from "@/lib/client/api";

/** The tab stores only a digest of the command scope and its opaque idempotency key. */
async function commandSlot(actor: string, path: string, subject: string) {
  const input = new TextEncoder().encode(JSON.stringify([actor, path, subject, "dev"]));
  const digest = await crypto.subtle.digest("SHA-256", input);
  return "mapping-test:" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function TestRequest({
  actorId,
  path,
  href,
  subject,
  destination,
}: {
  actorId: string;
  path: string;
  href: string;
  subject: string;
  destination: string;
}) {
  const router = useRouter();
  const [slot, setSlot] = useState(""),
    [uncertain, setUncertain] = useState(false);
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    if (subject)
      void commandSlot(actorId, path, subject)
        .then((storageKey) => {
          if (!active) return;
          setUncertain(!!sessionStorage.getItem(storageKey));
          setSlot(storageKey);
        })
        .catch(() => {
          if (active) setError("This tab could not open session storage for tracking a test request.");
        });
    return () => {
      active = false;
    };
  }, [actorId, path, subject]);
  async function send() {
    if (lock.current || !subject || !slot) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const key = sessionStorage.getItem(slot) ?? crypto.randomUUID();
      // Persist before issuing the command. An interrupted response or reload can only recheck this same key.
      sessionStorage.setItem(slot, key);
      setUncertain(true);
      const result = await api<ExecutionDto>(path + "/test", {
        method: "POST",
        body: JSON.stringify({ subjectId: subject, environment: "dev", idempotencyKey: key }),
      });
      sessionStorage.removeItem(slot);
      router.push(`${href}/executions/${result.id}`);
    } catch (e) {
      setError(errorText(e));
      lock.current = false;
      setPending(false);
    }
  }
  return (
    <Panel title="Development test" description={`Sends the published mapping to ${destination} in Development.`}>
      <div className="grid justify-items-start gap-list">
        {error && (
          <Notice tone="warn" live>
            {error}
          </Notice>
        )}
        {uncertain && !pending && (
          <Notice tone="warn" live>
            The request may already be queued. Checking it again uses the same request key.
          </Notice>
        )}
        <Button pending={pending} disabled={!subject || !slot} onClick={() => void send()}>
          {uncertain ? "Check test request" : "Send test request"}
        </Button>
      </div>
    </Panel>
  );
}
