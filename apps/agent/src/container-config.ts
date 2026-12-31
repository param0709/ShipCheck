import { z } from "zod";

/**
 * Everything the container runtimes read from the environment, in one place and
 * validated once at startup. A container that is configured wrongly says so and
 * stops, rather than starting and failing later in a way nobody can read.
 *
 * Existing variable names are kept exactly as they are, so the same settings
 * work on a desktop, in a test and in a container.
 */
const shared = {
  /** Where the local ranking model lives inside the image. */
  SHIPCHECK_MODEL_PATH: z.string().min(1).default("models"),
  /**
   * Which Chromium to drive. "chromium" (the default here) means the browser
   * that came with the image, so nothing depends on a Chrome installed on the
   * host. A named channel is still honoured for desktop use.
   */
  SHIPCHECK_BROWSER_CHANNEL: z.string().default("chromium"),
  SHIPCHECK_BROWSER_ARGS: z.string().default(""),
  SHIPCHECK_HEADLESS: z.enum(["true", "false"]).default("true"),
  /**
   * Whether a diagnostic screenshot may be kept. Unknown, the safe value, is
   * the default: a page's own text can carry an address that masking a field
   * does not remove.
   */
  SHIPCHECK_EVIDENCE_TRUST: z.enum(["trusted", "unknown"]).default("unknown"),
  /** Where temporary files go. Cloud Run gives a writable /tmp in memory. */
  SHIPCHECK_TMPDIR: z.string().min(1).default("/tmp"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
};

/**
 * The cloud settings both runtimes share. A deployment that names a project
 * and a database gets the Google Cloud implementations; one that names none
 * stays entirely local, which is what tests and `npm run start:local` use.
 */
const cloud = {
  /** Google Cloud project. Without it, nothing cloud-backed is constructed. */
  SHIPCHECK_GCP_PROJECT: z.string().min(1).optional(),
  SHIPCHECK_GCP_LOCATION: z.string().min(1).default("asia-south1"),
  /** Firestore database id. "(default)" is Firestore's own default name. */
  SHIPCHECK_FIRESTORE_DATABASE: z.string().min(1).default("(default)"),
  /** The private bucket for snapshots, evidence and large requests. */
  SHIPCHECK_STORAGE_BUCKET: z.string().min(1).optional(),
  /** Days an object is kept. Matches the bucket's own lifecycle rule. */
  SHIPCHECK_EVIDENCE_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /** The production worker job a run is dispatched to. */
  SHIPCHECK_WORKER_JOB: z.string().min(1).default("shipcheck-worker"),
  /**
   * Whether this deployment may point a browser at a customer's own address.
   *
   * It is false until the infrastructure's own egress restrictions have been
   * verified on the deployment, because the application's destination policy
   * is the inner layer, not the only one. While it is false, a run may only
   * target an address this deployment explicitly authorises below, which is
   * how a deployment is verified without opening it to the whole web.
   */
  SHIPCHECK_EXTERNAL_EXECUTION_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /**
   * Addresses a run may target while external execution is off: a
   * comma-separated list of origins, matched exactly by scheme, host and port.
   * Empty means no run can start at all, which is the closed state.
   */
  SHIPCHECK_AUTHORISED_ORIGINS: z.string().default(""),
  /**
   * Whether a run may send page content to an AI model provider. `off` is the
   * default and refuses every such run. `allowlist` allows only the people
   * named below, which is the controlled staging trial. `on` is for a
   * deployment whose consent wording and provider terms have been approved.
   */
  SHIPCHECK_AI_PAGE_CONTEXT: z.enum(["off", "allowlist", "on"]).default("off"),
  /** Person identifiers (as the service knows them), comma separated, for `allowlist`. */
  SHIPCHECK_AI_PAGE_CONTEXT_TESTERS: z.string().default(""),
};

export const cloudEnvSchema = z.object(cloud);
export type CloudEnv = z.infer<typeof cloudEnvSchema>;

export const serviceEnvSchema = z.object({
  ...shared,
  /** Cloud Run sets PORT; 8080 is its default and ours. */
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  HOST: z.string().min(1).default("0.0.0.0"),
  /**
   * The bearer token every /api route demands. There is no default: a service
   * with no token serves health alone and refuses the rest, which is the safe
   * closed state rather than an open one.
   */
  SHIPCHECK_SERVICE_TOKEN: z.string().min(32).optional(),
  ...cloud,
  /**
   * Signs the browser's session cookie. Without it there is no browser
   * pathway at all: the service answers machine callers holding the bearer
   * token and nothing else, which is the closed state.
   */
  SHIPCHECK_SESSION_SECRET: z.string().min(32).optional(),
  /** How a person proves who they are: a Google identity token, or an invite code. */
  SHIPCHECK_SIGNIN_MODE: z.enum(["none", "google", "invite"]).default("none"),
  /** The audience a Google identity token must carry for this deployment. */
  /**
   * Service accounts whose own identity tokens may call reconciliation, as
   * addresses, comma separated. Cloud Scheduler sets Authorization itself when
   * OIDC is configured, so this is how a scheduler is authorised without a
   * shared secret anywhere in its configuration.
   */
  SHIPCHECK_RECONCILER_ACCOUNTS: z.string().default(""),
  /** The audience those tokens must carry. Defaults to the sign-in audience. */
  SHIPCHECK_RECONCILE_AUDIENCE: z.string().min(1).optional(),
  SHIPCHECK_IDENTITY_AUDIENCE: z.string().min(1).optional(),
  /**
   * Where a person is sent to sign in, for a deployment that uses Google
   * identity. ShipCheck does not run an identity provider: the deployment's own
   * sign-in page issues the token and returns the person here. Without it the
   * page says plainly that sign-in is not finished being set up, rather than
   * asking a product manager to paste an identity token.
   */
  SHIPCHECK_SIGNIN_URL: z.string().url().optional(),
  /** SHA-256 digests of the accepted invite codes, comma separated. */
  SHIPCHECK_INVITE_DIGESTS: z.string().default(""),
  /** Session lifetime in hours. */
  SHIPCHECK_SESSION_HOURS: z.coerce.number().int().min(1).max(720).default(12),
  /** Set false only for a local http deployment; cookies are Secure by default. */
  SHIPCHECK_COOKIE_SECURE: z.enum(["true", "false"]).default("true"),
  /** How many runs may be going across the whole platform, and per person. */
  SHIPCHECK_MAX_ACTIVE_RUNS: z.coerce.number().int().min(1).max(100).default(1),
  SHIPCHECK_MAX_ACTIVE_RUNS_PER_USER: z.coerce.number().int().min(1).max(10).default(1),
  /** The whole-run budget, in minutes, including waiting for a worker. */
  SHIPCHECK_RUN_DEADLINE_MINUTES: z.coerce.number().int().min(1).max(120).default(20),
});

export const workerEnvSchema = z.object({
  ...shared,
  /** The job to run, as a file path. "-" reads the job from standard input. */
  SHIPCHECK_JOB_FILE: z.string().min(1).default("-"),
  /** Where the structured result is written. "-" writes to standard output. */
  SHIPCHECK_RESULT_FILE: z.string().min(1).default("-"),
  /** Names this execution in every log line, for correlation. */
  SHIPCHECK_JOB_ID: z.string().min(1).optional(),
  ...cloud,
  /**
   * The run this execution is to carry out. Its presence is what puts the
   * worker in cloud mode: it then claims that run and reads its request from
   * durable storage instead of from a file or standard input. It is the only
   * thing a dispatch passes, and it is an opaque identifier, not data.
   */
  SHIPCHECK_RUN_ID: z.string().min(1).max(128).optional(),
});

export type ServiceEnv = z.infer<typeof serviceEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/** A configuration problem, said plainly, with no value of any variable in it. */
export class ConfigError extends Error {
  constructor(issues: readonly string[]) {
    super(`The configuration is not usable:\n- ${issues.join("\n- ")}`);
    this.name = "ConfigError";
  }
}

/**
 * Reads and checks the environment. Only the names of the variables at fault
 * are reported: their values may be secrets, and a secret in a startup log is
 * a secret in a log aggregator.
 */
export function readEnv<T extends z.ZodTypeAny>(schema: T, source: NodeJS.ProcessEnv): z.infer<T> {
  const parsed = schema.safeParse(source);
  if (parsed.success) return parsed.data;
  throw new ConfigError(
    parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
  );
}

/** The browser options the adapters take, derived from the checked settings. */
export function browserSettings(env: {
  readonly SHIPCHECK_BROWSER_CHANNEL: string;
  readonly SHIPCHECK_HEADLESS: "true" | "false";
}): { readonly channel: string | undefined; readonly headless: boolean } {
  const channel = env.SHIPCHECK_BROWSER_CHANNEL.trim();
  return {
    // "chromium" and an empty value both mean the browser in the image.
    channel: channel === "" || channel === "chromium" ? undefined : channel,
    headless: env.SHIPCHECK_HEADLESS !== "false",
  };
}
