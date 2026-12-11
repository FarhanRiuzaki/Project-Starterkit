"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useCallback, useState } from "react";
import { type ComboOption, Combobox, ConfirmActionDialog, Field } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@starterkit/ui/ui/dialog";
import { Icon } from "@starterkit/ui/ui/icon";
import { SpinnerIcon } from "@starterkit/ui/ui/icons";
import { toast } from "@starterkit/ui/ui/toast";
import type { Page } from "@starterkit/shared/contracts/common";
import type { SpaceCandidateDto, SpaceMemberDto } from "@starterkit/shared/contracts/spaces";
import { SpaceRolePicker } from "@/components/space-role-picker";
import { api, errorText, isAccessDenied } from "@/lib/client/api";
import { useAuth } from "@/lib/client/auth-context";
import { spaceCandidates, SPACES_KEY } from "@/lib/shared/queries";
import { membershipProblems } from "@/lib/shared/membership";
import { useAfterMembershipChange } from "@/lib/client/use-after-membership-change";

type Space = { id: string; name: string };
const memberUrl = (spaceId: string, userId: string) => `/api/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`;
const ERROR = "text-body-sm text-down-ink";
/** The role set uses catalog keys, regardless of how the names are ordered. */
export const sameRoles = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((key) => right.includes(key));

function useSetRoles(space: Space) {
  const changed = useAfterMembershipChange();
  const qc = useQueryClient();
  return async (userId: string, roles: string[]) => {
    try {
      await api(memberUrl(space.id, userId), { method: "PUT", body: JSON.stringify({ roles }) });
    } catch (error) {
      if (isAccessDenied(error)) void qc.invalidateQueries({ queryKey: SPACES_KEY });
      throw error;
    }
    await changed();
  };
}

/** A role dialog: title, description, the fields, an inline failure beside the submit, Cancel and the submit button. */
function RolesDialog({ title, description, phone, busy, error, submitLabel, canSubmit, create = false, onClose, onSubmit, returnFocus, children }: {
  title: string; description: string; phone?: "top"; busy: boolean; error: string | null; submitLabel: string; canSubmit: boolean;
  /** The submit adds something (create intent, green). */
  create?: boolean;
  onClose: () => void; onSubmit: () => void; returnFocus: () => void; children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent phone={phone} className="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)]" onCloseAutoFocus={(e) => { e.preventDefault(); returnFocus(); }}>
        <form noValidate className="flex min-h-0 flex-col" onSubmit={(e: FormEvent) => { e.preventDefault(); if (canSubmit && !busy) onSubmit(); }}>
          <DialogHeader className="shrink-0">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <fieldset disabled={busy} className="grid min-w-0 gap-4">
            {children}
            {error && <p role="alert" className={ERROR}>{error}</p>}
          </fieldset>
          </DialogBody>
          <DialogFooter className="shrink-0">
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" variant={create ? "create-solid" : undefined} disabled={!canSubmit} pending={busy}>{busy && <Icon icon={SpinnerIcon} className="motion-safe:animate-spin" />}{submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Runs `fn` with the dialog busy; a failure stays in the dialog (the API's 403 / 409 message). */
function useRun(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function ChangeRolesDialog({ space, member, onClose, returnFocus, onAccessLost }: {
  space: Space; member: SpaceMemberDto; onClose: () => void; returnFocus: () => void; onAccessLost: () => void;
}) {
  const [roles, setRoles] = useState(member.roles);
  const setMember = useSetRoles(space);
  const { busy, error, run } = useRun(onClose);
  const none = roles.length === 0;
  const changed = !sameRoles(roles, member.roles);
  return (
    <RolesDialog title={`Change roles for ${member.name}`} description={`Roles apply to the ${space.name} space only.`} busy={busy} error={error}
      submitLabel="Save roles" canSubmit={changed && !none} onClose={onClose} returnFocus={returnFocus}
      onSubmit={() => void run(async () => { await setMember(member.userId, roles); toast(`Changed the roles of ${member.name} (${member.username}).`); })}>
      <SpaceRolePicker spaceId={space.id} legend={`Roles in ${space.name}`} value={roles} onChange={setRoles} initialNames={member.roleNames} onAccessLost={onAccessLost} />
      {none && <p role="alert" className={ERROR}>Pick at least one role. To take {member.name} out of this space, use Remove from space.</p>}
    </RolesDialog>
  );
}

/**
 * Add member: a person from the app's users (GET …/candidates; members are marked and
 * can't be picked) and their roles; Add member stays on, and submitting without a person or a role says what is missing
 * inline (as Change roles does for no roles); one PUT for that user.
 */
export function AddMemberDialog({ space, onClose, returnFocus, onAccessLost }: {
  space: Space; onClose: () => void; returnFocus: () => void; onAccessLost: () => void;
}) {
  const qc = useQueryClient();
  const [person, setPerson] = useState<ComboOption | null>(null);
  const [roles, setRoles] = useState<string[]>([]);
  const [tried, setTried] = useState(false);
  const setMember = useSetRoles(space);
  const { busy, error, run } = useRun(onClose);
  const loadOptions = useCallback(async (q: string, signal: AbortSignal) => {
    const { key, url } = spaceCandidates(space.id, q);
    const page = await qc.fetchQuery({ queryKey: key, queryFn: () => api<Page<SpaceCandidateDto>>(url, { signal }) });
    return page.items.map((c) => ({ value: c.userId, label: c.name, description: c.member ? `${c.username} (already a member)` : c.username, disabled: c.member }));
  }, [qc, space.id]);
  const problems = tried ? membershipProblems({ target: person, roles }, "person") : null;
  return (
    <RolesDialog title={`Add a member to ${space.name}`} phone="top" busy={busy} error={error} create
      description="Find anyone with an account in this app by name or username."
      submitLabel="Add member" canSubmit onClose={onClose} returnFocus={returnFocus}
      onSubmit={() => {
        if (!person || membershipProblems({ target: person, roles }, "person")) { setTried(true); if (!person) document.getElementById("add-member-person")?.focus(); return; }
        // A candidate that can be picked is not a member yet, so its description is the username.
        void run(async () => { await setMember(person.value, roles); toast(`Added ${person.label} (${person.description}) to ${space.name}.`); });
      }}>
      <Field id="add-member-person" label="Person" required error={problems?.target}>
        <Combobox id="add-member-person" label="Person" placeholder="Name or username" value={person} onChange={setPerson} loadOptions={loadOptions}
          emptyText="No one matches. Try another name or username." />
      </Field>
      <SpaceRolePicker spaceId={space.id} legend={`Roles in ${space.name}`} value={roles} onChange={setRoles} onAccessLost={onAccessLost} />
      {problems?.roles && <p role="alert" className={ERROR}>{problems.roles}</p>}
    </RolesDialog>
  );
}

/**
 * Remove from space: destructive confirm; the API's 403 / 409 stays in the dialog.
 */
export function RemoveMemberDialog({ space, member, onClose, returnFocus }: {
  space: Space; member: SpaceMemberDto; onClose: () => void; returnFocus: () => void;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const auth = useAuth();
  const leavesSpace = member.userId === auth.user.id && !auth.can("space.view");
  const changed = useAfterMembershipChange();
  async function remove() {
    try {
      await api(memberUrl(space.id, member.userId), { method: "DELETE" });
    } catch (err) {
      if (isAccessDenied(err)) void qc.invalidateQueries({ queryKey: SPACES_KEY });
      throw new Error(errorText(err));
    }
    toast(`Removed ${member.name} (${member.username}) from ${space.name}.`);
    if (leavesSpace) router.push("/spaces");
    await changed();
  }
  return (
    <ConfirmActionDialog open onOpenChange={(o) => { if (!o) onClose(); }} auditFields={false} reasons={[]} destructive impact={[]}
      title={`Remove ${member.name} from ${space.name}?`}
      description={`${member.name} loses the space roles on this membership. Past actions stay in the activity log.`}
      actionLabel="Remove from space" onConfirm={remove} onCloseAutoFocus={(e) => { e.preventDefault(); returnFocus(); }} />
  );
}
