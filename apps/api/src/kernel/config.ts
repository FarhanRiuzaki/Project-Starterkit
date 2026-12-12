import { z } from "zod";
import { isIPv4 } from "node:net";

const int = (min: number, max: number, dflt: number) => z.coerce.number().int().min(min).max(max).default(dflt);
const flag = z.enum(["true", "false"]).default("false").transform((v) => v === "true");
/** Standard base64 that decodes to exactly 32 bytes. */
const key32 = z.string().refine((v) => /^[A-Za-z0-9+/]{43}=$/.test(v) && Buffer.from(v, "base64").length === 32, {
  message: "must be base64 of exactly 32 bytes",
});

const Fields = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_HOST: z.string().default("127.0.0.1"),
  REPORT_SFTP_ALLOWED_HOSTS: z.string().default("").transform(s => s.toLowerCase().split(",").map(h => h.trim()).filter(Boolean)),
  REPORT_ROOT: z.string().optional(),
  REPORT_WORKER_ORIGIN: z.string().optional(),
  REPORT_CHROMIUM_PATH: z.string().min(1).optional(),
  API_PORT: int(1, 65535, 4000),
  DATABASE_URL: z.string(),
  MIGRATION_DATABASE_URL: z.string().optional(),
  DB_POOL_MAX: int(1, 100, 10),
  // The worker process (src/worker.ts): its job pool (kernel/worker-db.ts) and its probe port on API_HOST.
  WORKER_DB_POOL_MAX: int(1, 100, 10),
  JOB_STATEMENT_TIMEOUT_MS: int(1000, 3_600_000, 120_000),
  WORKER_HEALTH_PORT: int(1, 65535, 4100),
  /** pg-boss's own pool (kernel/jobs.ts), in the API and the worker: its statements are short, so it stays small. */
  JOBS_POOL_MAX: int(1, 20, 3),
  /** The role of DATABASE_URL; db:migrate grants it DML on pg-boss's schema (it never runs DDL there). */
  APP_DB_ROLE: z.string().optional(),
  INTERNAL_API_TOKEN: z.string().min(32),
  DATA_ENCRYPTION_KEY: key32,
  SESSION_TTL_HOURS: int(1, 24, 12),
  SESSION_IDLE_MINUTES: int(5, 1440, 120),
  APP_URL: z.url().default("http://localhost:3000"),
  MAIL_TRANSPORT: z.enum(["log", "smtp"]).default("log"),
  /** A trial only: production may keep MAIL_TRANSPORT=log (no mail is sent; index.ts warns at boot). */
  ALLOW_MAIL_LOG: flag,
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  AUDIT_RETENTION_DAYS: int(30, 3650, 365),
  /** The connector call log: rows deleted after this many days, the full (encrypted) call cleared after the second. */
  CALL_LOG_RETENTION_DAYS: int(1, 3650, 90),
  CALL_LOG_FULL_RETENTION_DAYS: int(1, 3650, 30),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  OAUTH_MOCK: flag,
  LDAP_MOCK: flag,
  /** A dev lab only: connectors may call loopback and private addresses (modules/integrations/egress.ts). Refused in production. */
  INTEGRATION_ALLOW_PRIVATE: flag,
  /**
   * Production too: private IPv4 ranges a connector may call, as CIDRs ("10.20.0.0/16,192.168.5.10/32"), for a provider
   * on the organisation's own network. Loopback and link-local (the metadata service) stay refused (egress.ts).
   */
  INTEGRATION_PRIVATE_CIDRS: z.string().trim().regex(/^$|^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}(\s*,\s*\d{1,3}(\.\d{1,3}){3}\/\d{1,2})*$/, { message: "must be IPv4 CIDRs separated by commas" }).refine(value => value === "" || value.split(",").every(cidr => {
    const [ip, bits] = cidr.trim().split("/");
    return isIPv4(ip!) && Number(bits) <= 32;
  }), { message: "must contain valid IPv4 addresses and prefixes from 0 to 32" }).default(""),
  LDAP_URL: z.string().regex(/^ldaps?:\/\/\S+$/i, { message: "must start with ldap:// or ldaps://" }).optional(),
  LDAP_BIND_DN: z.string().optional(),
  LDAP_BIND_PASSWORD: z.string().optional(),
  LDAP_BASE_DN: z.string().optional(),
  // Without {username} every sign-in would search the same entry.
  LDAP_USER_FILTER: z.string().refine((v) => v.includes("{username}"), { message: "must contain {username}" }).default("(uid={username})"),
  LDAP_STARTTLS: flag,
  // Google and Apple sign-in: each provider is on when all of its keys are set (redirect: APP_URL/api/auth/oauth/<provider>/callback).
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  APPLE_CLIENT_ID: z.string().optional(),
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_KEY_ID: z.string().optional(),
  /** The Sign in with Apple key (.p8): PKCS#8 PEM; line breaks may be written as \n. */
  APPLE_PRIVATE_KEY: z.string().refine((v) => v.includes("-----BEGIN PRIVATE KEY-----"), { message: "must be a PKCS#8 PEM (BEGIN PRIVATE KEY)" }).optional(),
});
const Schema = Fields.transform((c) => ({ ...c, MIGRATION_DATABASE_URL: c.MIGRATION_DATABASE_URL ?? c.DATABASE_URL }));
/** What the pool needs (kernel/db.ts builds it when it loads). */
const DbFields = Fields.pick({ DATABASE_URL: true, DB_POOL_MAX: true });
/** What pg-boss's pool needs (kernel/jobs.ts opens it on first use). */
const JobsFields = Fields.pick({ DATABASE_URL: true, JOBS_POOL_MAX: true });
/** What the worker process reads (src/worker.ts, kernel/worker-db.ts); it needs none of the API's secrets. */
const WorkerFields = Fields.pick({
  DATABASE_URL: true, JOBS_POOL_MAX: true, API_HOST: true, WORKER_DB_POOL_MAX: true, JOB_STATEMENT_TIMEOUT_MS: true, WORKER_HEALTH_PORT: true,
});
/** The key of encryptSecret/decryptSecret (kernel/crypto.ts), read alone so the worker decrypts without the API's secrets. */
const ReportFields = Fields.pick({ REPORT_SFTP_ALLOWED_HOSTS: true, REPORT_ROOT: true, REPORT_CHROMIUM_PATH: true, REPORT_WORKER_ORIGIN: true });
export const reportConfig = () => loadPicked(ReportFields, process.env);
const EgressFields = Fields.pick({ NODE_ENV: true, INTEGRATION_ALLOW_PRIVATE: true, INTEGRATION_PRIVATE_CIDRS: true });
const egressProblems = (e: Record<string, string>) => e.NODE_ENV === "production" && e.INTEGRATION_ALLOW_PRIVATE === "true"
  ? ["INTEGRATION_ALLOW_PRIVATE (must be false in production)"] : [];
const KeyFields = Fields.pick({ DATA_ENCRYPTION_KEY: true });

export type Config = z.output<typeof Schema>;

/** Every key the schema reads (apps/api/.env.example must name each; its test checks). */
export const CONFIG_KEYS = Object.keys(Fields.shape);

export const GOOGLE_KEYS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const;
export const APPLE_KEYS = ["APPLE_CLIENT_ID", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"] as const;

/**
 * Rules across keys, on the raw env so they're reported even when a field is invalid (zod skips refinements of an
 * object with field issues). Raw values are the enum strings; anything else is a field issue already.
 */
function crossKeyProblems(e: Record<string, string>): string[] {
  const out: string[] = egressProblems(e);
  if (e.MAIL_TRANSPORT === "smtp") {
    if (!e.SMTP_URL) out.push("SMTP_URL (required when MAIL_TRANSPORT=smtp)");
    if (!e.MAIL_FROM) out.push("MAIL_FROM (required when MAIL_TRANSPORT=smtp)");
  }
  if (e.LDAP_URL && !e.LDAP_BASE_DN) out.push("LDAP_BASE_DN (required when LDAP_URL is set)");
  // A provider's keys come all together or not at all: half a provider would show a button that can't work.
  for (const keys of [GOOGLE_KEYS, APPLE_KEYS]) {
    if (keys.some((k) => e[k])) out.push(...keys.filter((k) => !e[k]).map((k) => `${k} (required with ${keys.filter((x) => e[x]).join(", ")})`));
  }
  if (e.NODE_ENV === "production") {
    if (e.MAIL_TRANSPORT !== "smtp" && e.ALLOW_MAIL_LOG !== "true") out.push("MAIL_TRANSPORT (must be smtp in production, or ALLOW_MAIL_LOG=true for a trial)");
    if (!e.APP_URL) out.push("APP_URL (required in production: the public origin the reset and invitation links point to)");
    if (e.OAUTH_MOCK === "true") out.push("OAUTH_MOCK (must be false in production)");
    if (e.LDAP_MOCK === "true") out.push("LDAP_MOCK (must be false in production)");
    if (/^ldap:\/\//i.test(e.LDAP_URL ?? "") && e.LDAP_STARTTLS !== "true") out.push("LDAP_URL (production needs ldaps:// or LDAP_STARTTLS=true)");
    // smtp:// alone sends the password and the reset links in clear text whenever the server offers no STARTTLS.
    if (e.MAIL_TRANSPORT === "smtp" && e.SMTP_URL && !/^smtps:\/\//i.test(e.SMTP_URL) && !/[?&]requireTLS=true(&|$)/.test(e.SMTP_URL)) {
      out.push("SMTP_URL (production needs smtps:// or ?requireTLS=true)");
    }
  }
  return out;
}

const nonEmpty = (env: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== "")) as Record<string, string>;
const issues = (e: z.ZodError | undefined) => e?.issues.map((i) => `${i.path.join(".")} (${i.code === "custom" ? i.message : i.code})`) ?? [];
const invalid = (why: string[]) => new Error(`Invalid API configuration: ${[...new Set(why)].join(", ")}. See apps/api/.env.example.`);

/**
 * Validated API settings from `env` (empty strings count as unset). A missing or invalid value throws one error that
 * names every bad key and why, never a value.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const set = nonEmpty(env);
  const r = Schema.safeParse(set);
  const why = [...issues(r.error), ...crossKeyProblems(set)];
  if (r.success && !why.length) return r.data;
  throw invalid(why);
}

/**
 * Only DATABASE_URL and DB_POOL_MAX, validated the same way: the pool is built when kernel/db.ts loads, so the one-shot
 * scripts (db:seed) that import the modules run without the server's secrets. The server checks everything at boot
 * (`config()` in index.ts).
 */
export function loadDbConfig(env: Record<string, string | undefined>): z.output<typeof DbFields> {
  return loadPicked(DbFields, env);
}

/** Only DATABASE_URL and JOBS_POOL_MAX (pg-boss's pool), validated the same way. */
export function loadJobsConfig(env: Record<string, string | undefined>): z.output<typeof JobsFields> {
  return loadPicked(JobsFields, env);
}

/** Only the keys the worker process reads (WorkerFields), validated the same way. */
export function loadWorkerConfig(env: Record<string, string | undefined>): z.output<typeof WorkerFields> {
  loadEgressConfig(env);
  return loadPicked(WorkerFields, env);
}

function loadPicked<S extends z.ZodType>(fields: S, env: Record<string, string | undefined>): z.output<S> {
  const r = fields.safeParse(nonEmpty(env));
  if (r.success) return r.data;
  throw invalid(issues(r.error));
}

let key: string | undefined;
/** DATA_ENCRYPTION_KEY from process.env, validated, read once. */
export const encryptionKey = (): string => (key ??= loadPicked(KeyFields, process.env).DATA_ENCRYPTION_KEY);

let cached: Config | undefined;
/** `loadConfig(process.env)`, read once. */
export const config = (): Config => (cached ??= loadConfig(process.env));

/** Shared API/worker egress settings, independent of API credentials and mail configuration. */
export function loadEgressConfig(env: Record<string, string | undefined>): z.output<typeof EgressFields> {
  const set = nonEmpty(env), result = EgressFields.safeParse(set);
  const why = [...issues(result.error), ...egressProblems(set)];
  if (result.success && !why.length) return result.data;
  throw invalid(why);
}
let egress: z.output<typeof EgressFields> | undefined;
export const egressConfig = () => (egress ??= loadEgressConfig(process.env));
