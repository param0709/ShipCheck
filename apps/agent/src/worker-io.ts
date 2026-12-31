import { readFile, writeFile } from "node:fs/promises";

import { z } from "zod";
import { approvedRunEnvelopeSchema, requirementSchema, testCaseSchema } from "@shipcheck/core";

/**
 * One job, as the worker will accept it. The version is explicit and checked:
 * a request from a queue that this build does not understand is refused rather
 * than guessed at.
 */
export const workerJobSchema = z.object({
  version: z.literal(1),
  jobId: z.string().min(1).max(128),
  origin: z.string().url(),
  envelope: approvedRunEnvelopeSchema,
  cases: z.array(testCaseSchema).min(1),
  requirements: z.array(requirementSchema).min(1),
  /** The person's own approval for AI planning. Absent means denied. */
  allowModelPlanning: z.boolean().default(false),
  /** Separate approval to send page content to a model. Absent means denied. */
  allowPageContext: z.boolean().optional(),
  pageContextConsent: z.string().max(40).optional(),
});

export type WorkerJob = z.infer<typeof workerJobSchema>;

/**
 * Where a job comes from and where its result goes. Today both are a local
 * file or a stream, which is all a controlled test needs and all a Cloud Run
 * Job needs to be exercised. Firestore, Cloud Storage and Cloud Tasks become
 * further implementations of these two functions, and nothing above them
 * changes.
 */
export interface JobSource {
  read(): Promise<unknown>;
}

export interface ResultSink {
  write(result: unknown): Promise<void>;
}

/** A job read from a file, or from standard input when the path is "-". */
export function fileJobSource(path: string, stdin: NodeJS.ReadableStream = process.stdin): JobSource {
  return {
    async read(): Promise<unknown> {
      const text = path === "-" ? await readAll(stdin) : await readFile(path, "utf8");
      if (text.trim() === "") throw new Error("The job input was empty.");
      try {
        return JSON.parse(text);
      } catch {
        throw new Error("The job input is not valid JSON.");
      }
    },
  };
}

/** A result written to a file, or to standard output when the path is "-". */
export function fileResultSink(
  path: string,
  stdout: NodeJS.WritableStream = process.stdout,
): ResultSink {
  return {
    async write(result: unknown): Promise<void> {
      const text = `${JSON.stringify(result, null, 2)}\n`;
      if (path === "-") {
        stdout.write(text);
        return;
      }
      await writeFile(path, text, "utf8");
    },
  };
}

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}
