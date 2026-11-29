"use client";

import { useState } from "react";
import { ActionMenu, CategoryChip, Checkbox, Facts, Field, InfoTip, Notice, Panel, StatusChip } from "@starterkit/ui/ds";
import { Button } from "@starterkit/ui/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@starterkit/ui/ui/dialog";
import { Icon } from "@starterkit/ui/ui/icon";
import { EditIcon, KeyIcon, SpinnerIcon } from "@starterkit/ui/ui/icons";
import { Input } from "@starterkit/ui/ui/input";
import { PasswordInput } from "@starterkit/ui/ui/password-input";
import { Textarea } from "@starterkit/ui/ui/textarea";
import { toast } from "@starterkit/ui/ui/toast";
import type { ConnectorDetailDto, EnvironmentSettings, TokenCheckDto } from "@starterkit/shared/contracts/integrations";
import { type Environment, ENVIRONMENT_LABEL } from "@starterkit/shared/integrations";
import { LazyConfirmActionDialog } from "@/components/lazy-confirm";
import { ReviewPanel } from "@/components/review-panel";
import { api, errorText } from "@/lib/client/api";
import { statusTone } from "@/lib/shared/categories";
import { CHANGED, callsGoTo } from "./connector-model";

// One environment of a connector (DEC-053): its address and ids (in the version), its credentials (apart, encrypted:
// Set / Not set, Replace) and Get token, which asks the provider for a token with them. Production's credentials
// change through review: Replace sends a change, another integration manager approves it.

type SecretKey = "clientId" | "clientSecret" | "publicKey" | "caBundle";
const SECRET_LABEL: Record<SecretKey, string> = { clientId: "Client ID", clientSecret: "Client secret", publicKey: "Provider public key", caBundle: "CA bundle (optional)" };

function ReplaceDialog({ id, env, what, onDone, onClose }: { id: string; env: Environment; what: SecretKey; onDone: (d: ConnectorDetailDto) => void; onClose: () => void }) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pem = what === "publicKey" || what === "caBundle";
  async function save() {
    if (!value.trim()) { setError(`Enter the ${SECRET_LABEL[what].toLowerCase()}.`); return; }
    setBusy(true); setError(null);
    try {
      onDone(await api<ConnectorDetailDto>(`/api/integrations/connectors/${encodeURIComponent(id)}/secrets`, { method: "PUT", body: JSON.stringify({ environment: env, [what]: value.trim() }) }));
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent phone="top">
        <DialogHeader>
          <DialogTitle>Replace {SECRET_LABEL[what].toLowerCase()} · {ENVIRONMENT_LABEL[env]}</DialogTitle>
          <DialogDescription>{env === "prod"
            ? "It is stored encrypted and never shown again. Calls use it once another integration manager approves the change; until then they keep the current one."
            : "It is stored encrypted and never shown again. Calls use it from now on."}</DialogDescription>
        </DialogHeader>
        <DialogBody>
        <Field id="secret-value" label={SECRET_LABEL[what]} required error={error}>
          {pem
            ? <Textarea id="secret-value" rows={6} value={value} onChange={(e) => setValue(e.target.value)} className="font-mono" placeholder="-----BEGIN PUBLIC KEY-----" disabled={busy} />
            : what === "clientSecret"
              ? <PasswordInput id="secret-value" value={value} autoComplete="off" onChange={(e) => setValue(e.target.value)} disabled={busy} />
              : <Input id="secret-value" value={value} autoComplete="off" onChange={(e) => setValue(e.target.value)} disabled={busy} />}
        </Field>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" variant="edit" onClick={() => void save()} disabled={busy} aria-busy={busy || undefined}>
            <Icon icon={busy ? SpinnerIcon : EditIcon} className={busy ? "motion-safe:animate-spin" : undefined} />{env === "prod" ? "Send for approval" : `Replace ${SECRET_LABEL[what].toLowerCase()}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A setting as read: in mono (an address, an id), or "Not set". */
const machine = (v: string) => (v ? <span className="font-mono">{v}</span> : <span className="text-fg-3">Not set</span>);

export function EnvironmentCard({ c, env, settings, onSettings, editing, canEdit, active, changed = false, onDetail }: {
  c: ConnectorDetailDto; env: Environment; settings: EnvironmentSettings; onSettings: (s: EnvironmentSettings) => void; editing: boolean; canEdit: boolean; active: boolean;
  /** Its settings differ from the live version's (a version under review). */
  changed?: boolean;
  onDetail: (d: ConnectorDetailDto) => void;
}) {
  const [replace, setReplace] = useState<SecretKey | null>(null);
  const [check, setCheck] = useState<{ busy: boolean; r: TokenCheckDto | { error: string } | null }>({ busy: false, r: null });
  const id = (k: string) => `env-${env}-${k}`;
  async function getToken() {
    setCheck({ busy: true, r: null });
    try {
      setCheck({ busy: false, r: await api<TokenCheckDto>(`/api/integrations/connectors/${encodeURIComponent(c.id)}/token-check`, { method: "POST", body: JSON.stringify({ environment: env }) }) });
    } catch (e) { setCheck({ busy: false, r: { error: errorText(e) } }); }
  }
  const set = (k: keyof EnvironmentSettings, v: string) => onSettings({ ...settings, [k]: v });
  const change = env === "prod" ? c.secretChange : null;
  const [busy, setBusy] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const changeUrl = (how: string) => `/api/integrations/connectors/${encodeURIComponent(c.id)}/secrets/${env}/${how}`;
  async function decide(how: "approve" | "reject" | "discard", body?: object): Promise<boolean> {
    setBusy(how);
    try {
      onDetail(await api<ConnectorDetailDto>(changeUrl(how), { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) }));
      toast(how === "approve" ? "Production credentials replaced." : how === "reject" ? "Credentials change sent back." : "Credentials change discarded.");
      return true;
    } catch (e) { toast.error(errorText(e)); return false; } finally { setBusy(null); }
  }
  return (
    <Panel title={ENVIRONMENT_LABEL[env]} actions={active || changed ? <span className="flex flex-wrap items-center gap-2">{changed && <StatusChip {...CHANGED} />}{active && <CategoryChip label={callsGoTo(env)} slot="neutral" />}</span> : undefined}>
      <div className="grid gap-section">
        {/* read: the values in full (audit 2 B12), never in disabled inputs that cut them */}
        {!editing ? (
          <Facts items={[
            ["Address", machine(settings.baseUrl)], ["Host header", machine(settings.host)], ["Partner ID", machine(settings.partnerId)], ["Channel ID", machine(settings.channelId)],
            ["Token path", machine(settings.tokenPath ?? "")], ["Provider's certificate", settings.verifyTls ? "Checked" : "Not checked"],
          ]} />
        ) : <>
        <div className="grid gap-4 md:grid-cols-2">
          <Field id={id("url")} label="Address">
            <Input id={id("url")} value={settings.baseUrl} placeholder="https://openapi.provider.local:15000" className="font-mono" onChange={(e) => set("baseUrl", e.target.value)} />
          </Field>
          <Field id={id("host")} label="Host header">
            <Input id={id("host")} value={settings.host} className="font-mono" onChange={(e) => set("host", e.target.value)} />
          </Field>
          <Field id={id("partner")} label="Partner ID">
            <Input id={id("partner")} value={settings.partnerId} className="font-mono" onChange={(e) => set("partnerId", e.target.value)} />
          </Field>
          <Field id={id("channel")} label="Channel ID">
            <Input id={id("channel")} value={settings.channelId} className="font-mono" onChange={(e) => set("channelId", e.target.value)} />
          </Field>
          <Field id={id("token")} label="Token path" help="Where the access token is asked for, on the same address.">
            <Input id={id("token")} value={settings.tokenPath ?? ""} placeholder="/oauth/token" className="font-mono" onChange={(e) => set("tokenPath", e.target.value)} />
          </Field>
        </div>
        <span className="flex items-center gap-2">
          <Checkbox id={id("tls")} label="Check the provider's certificate" checked={!!settings.verifyTls} onToggle={() => onSettings({ ...settings, verifyTls: !settings.verifyTls })} />
          <label htmlFor={id("tls")} className="text-body-sm text-fg">Check the provider&apos;s certificate</label>
          <InfoTip label="About the certificate check" title="Certificate check">
            Off by default: the provider&apos;s internal endpoints carry certificates no client checks. The request and the answer stay encrypted either way. On: the CA bundle, else the server&apos;s trusted certificates, must accept it.
          </InfoTip>
        </span>
        </>}
        <ul className="grid divide-y divide-line" aria-label={`${ENVIRONMENT_LABEL[env]} credentials`}>
          {(Object.keys(SECRET_LABEL) as SecretKey[]).map((k) => (
            <li key={k} className="flex items-center justify-between gap-3 py-2">
              <span className="text-body-sm text-fg">{SECRET_LABEL[k]}</span>
              <span className="flex items-center gap-2">
                <StatusChip health={statusTone(c.secrets[env][k] ? "set" : k === "caBundle" ? "nothing" : "warning")} label={c.secrets[env][k] ? "Set" : k === "caBundle" ? (settings.verifyTls ? "Server's certificates" : "Not used") : "Not set"} />
                {canEdit && <Button type="button" variant="edit" size="sm" onClick={() => setReplace(k)}><Icon icon={EditIcon} />Replace</Button>}
              </span>
            </li>
          ))}
        </ul>
        {change && (
          <div className="grid gap-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><Notice tone="warn">A change of {change.replaced.map((k) => SECRET_LABEL[k].toLowerCase()).join(", ")} waits for approval. Calls keep the current credentials until it is approved.</Notice></div>
              {/* its maker (blocked from deciding their own, or a Superadmin who may override) may discard it */}
              {canEdit && (change.reviewBlocked || change.overrideOnly) && (
                <ActionMenu label="Actions for the credentials change" actions={[{ id: "discard", label: "Discard change", destructive: true, onSelect: () => setDiscarding(true) }]} />
              )}
            </div>
            {canEdit && (
              <ReviewPanel open={{ submittedBy: change.maker, submittedAt: change.at }} blocked={change.reviewBlocked} overrideOnly={change.overrideOnly} busy={busy}
                title="Production credentials change waits for approval" noun="change" publish="Approve change" onDecide={(how, body) => decide(how, body)} />
            )}
          </div>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" size="sm" onClick={() => void getToken()} disabled={check.busy} aria-busy={check.busy || undefined}>
              <Icon icon={check.busy ? SpinnerIcon : KeyIcon} className={check.busy ? "motion-safe:animate-spin" : undefined} />Get token
            </Button>
            <span role="status" className="text-body-sm">
              {check.r && ("error" in check.r ? <span className="text-down-ink">{check.r.error}</span>
                : <span className={check.r.ok ? "text-healthy-ink" : "text-down-ink"}>{check.r.message}</span>)}
            </span>
          </div>
        )}
      </div>
      {discarding && (
        <LazyConfirmActionDialog open onOpenChange={(o) => { if (!o) setDiscarding(false); }} auditFields={false} reasons={[]} destructive title="Discard the credentials change"
          description="The values you sent for approval go. Production keeps its current credentials." impact={["Nothing is replaced."]}
          actionLabel="Discard change" onConfirm={async () => { await decide("discard"); }} />
      )}
      {replace && <ReplaceDialog id={c.id} env={env} what={replace} onClose={() => setReplace(null)} onDone={(d) => { setReplace(null); onDetail(d); }} />}
    </Panel>
  );
}
