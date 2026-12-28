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
});

export const workerEnvSchema = z.object({
  ...shared,
  /** The job to run, as a file path. "-" reads the job from standard input. */
  SHIPCHECK_JOB_FILE: z.string().min(1).default("-"),
  /** Where the structured result is written. "-" writes to standard output. */
  SHIPCHECK_RESULT_FILE: z.string().min(1).default("-"),
  /** Names this execution in every log line, for correlation. */
  SHIPCHECK_JOB_ID: z.string().min(1).optional(),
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
