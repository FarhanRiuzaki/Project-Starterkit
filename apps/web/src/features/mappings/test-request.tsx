"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { ExecutionDto } from "@starterkit/shared/contracts/mappings";
import { Notice, Panel } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { api, errorText } from "@/lib/client/api";

export function TestRequest({
  path,
  href,
  subject,
  destination,
}: {
  path: string;
  href: string;
  subject: string;
  destination: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    key = useRef<string | null>(null);
  async function send() {
    if (lock.current || !subject) return;
    lock.current = true;
    setPending(true);
    setError("");
    key.current ??= crypto.randomUUID();
    try {
      const result = await api<ExecutionDto>(path + "/test", {
        method: "POST",
        body: JSON.stringify({ subjectId: subject, environment: "dev", idempotencyKey: key.current }),
      });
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
            {error} The request may already be queued. Checking it again uses the same request key.
          </Notice>
        )}
        <Button pending={pending} disabled={!subject} onClick={() => void send()}>
          {error ? "Check test request" : "Send test request"}
        </Button>
      </div>
    </Panel>
  );
}
