"use client";

import { useId, useState } from "react";
import { Field, Notice } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { PasswordInput } from "@starterkit/ui/ui/password-input";
import { Input } from "@starterkit/ui/ui/input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@starterkit/ui/ui/dialog";
import type { ReportDestinationDto } from "@starterkit/shared/contracts/reports";
import { api, errorText } from "@/lib/client/api";
import { reportDestinations } from "@/lib/shared/queries";

export function DestinationDialog({
  space,
  value,
  close,
  saved,
}: {
  space: string;
  value?: ReportDestinationDto;
  close: () => void;
  saved: () => Promise<void>;
}) {
  const prefix = useId(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const fields = [
    ["name", "Destination name"],
    ["host", "Hostname"],
    ["port", "Port"],
    ["directory", "Remote directory"],
    ["username", "Username"],
    ["fingerprint", "SHA-256 host key"],
    ["password", "Password"],
  ] as const;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)]">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const data = Object.fromEntries(new FormData(e.currentTarget));
            const payload = {
              ...data,
              port: Number(data.port),
              username: data.username || undefined,
              password: data.password || undefined,
              revision: value?.revision,
            };
            setBusy(true);
            setError("");
            try {
              await api(reportDestinations(space).path + (value ? "/" + value.id : ""), {
                method: value ? "PATCH" : "POST",
                body: JSON.stringify(payload),
              });
              await saved();
              close();
            } catch (problem) {
              setError(errorText(problem));
              setBusy(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{value ? "Edit destination" : "New destination"}</DialogTitle>
            <DialogDescription>Use an allowlisted SFTP server with OpenSSH hardlink support.</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <fieldset disabled={busy} className="grid min-w-0 gap-list">
              {fields.map(([key, label]) => (
                <Field
                  key={key}
                  label={label}
                  id={prefix + key}
                  required={(key !== "password" && key !== "username") || !value}
                  note={
                    key === "password" && value
                      ? "Enter both username and password to change the endpoint or rotate its credentials."
                      : undefined
                  }
                >
                  {key === "password" ? (
                    <PasswordInput id={prefix + key} name={key} required={!value} autoComplete="off" />
                  ) : (
                    <Input
                      id={prefix + key}
                      name={key}
                      required={key !== "username" || !value}
                      type={key === "port" ? "number" : "text"}
                      min={key === "port" ? 1 : undefined}
                      max={key === "port" ? 65535 : undefined}
                      autoComplete="off"
                      defaultValue={key === "username" ? "" : (value?.[key] ?? (key === "port" ? 22 : ""))}
                    />
                  )}
                </Field>
              ))}
              {error && (
                <Notice tone="error" live>
                  {error}
                </Notice>
              )}
            </fieldset>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" pending={busy}>
              Save destination
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
