import { redact } from "@shipcheck/core";

export type LogLevel = "debug" | "info" | "warn" | "error";

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * One line of JSON per event, which is what Cloud Logging reads, and nothing
 * in it that should not be read by everyone who can see the logs.
 *
 * Every string goes through the same redaction the reports use, so a token, a
 * key or a credential-shaped value cannot be logged even by accident. Page
 * text, PRDs and screenshots are never passed to it in the first place: what
 * is logged is the shape of the work — identifiers, counts, durations — not
 * the material.
 */
export interface Logger {
  readonly level: LogLevel;
  debug(message: string, fields?: Readonly<Record<string, unknown>>): void;
  info(message: string, fields?: Readonly<Record<string, unknown>>): void;
  warn(message: string, fields?: Readonly<Record<string, unknown>>): void;
  error(message: string, fields?: Readonly<Record<string, unknown>>): void;
  /** A child logger that repeats the same correlation fields on every line. */
  with(fields: Readonly<Record<string, unknown>>): Logger;
}

/** Values a log line may carry: no objects, so nothing large slips in. */
function clean(value: unknown): string | number | boolean | null {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return redact(value, 300);
  if (value instanceof Error) return redact(value.message, 300);
  return redact(String(value), 300);
}

export function createLogger(
  level: LogLevel,
  base: Readonly<Record<string, unknown>> = {},
  write: (line: string) => void = (line) => {
    process.stdout.write(`${line}\n`);
  },
): Logger {
  const emit = (severity: LogLevel, message: string, fields?: Readonly<Record<string, unknown>>): void => {
    if (ORDER[severity] < ORDER[level]) return;
    const entry: Record<string, unknown> = {
      severity: severity.toUpperCase(),
      time: new Date().toISOString(),
      message: redact(message, 500),
    };
    for (const [key, value] of Object.entries({ ...base, ...(fields ?? {}) })) {
      entry[key] = clean(value);
    }
    write(JSON.stringify(entry));
  };
  return {
    level,
    debug: (message, fields) => {
      emit("debug", message, fields);
    },
    info: (message, fields) => {
      emit("info", message, fields);
    },
    warn: (message, fields) => {
      emit("warn", message, fields);
    },
    error: (message, fields) => {
      emit("error", message, fields);
    },
    with: (fields) => createLogger(level, { ...base, ...fields }, write),
  };
}
