import { checkAnswer } from "@shipcheck/intelligence";

import { writeHeaders } from "../run/cloud-transport.js";

/**
 * The browser's half of the written answer. It posts this project's records
 * to ShipCheck's own endpoint, which holds the API keys; no key is in this
 * bundle or in the repository. The endpoint decides which provider answers.
 * Whatever comes back is checked against the same records before it is shown,
 * and the provider that wrote it is named on screen.
 */

export type Provider = "gemini" | "groq";

export type WrittenAnswer =
  | {
      readonly kind: "written";
      readonly text: string;
      readonly provider: Provider;
      readonly model: string;
    }
  | { readonly kind: "unavailable"; readonly reason: string };

/** How a provider is named to a reader. */
export function providerName(provider: Provider): string {
  return provider === "gemini" ? "Google Gemini" : "Groq";
}

const TIMEOUT_MS = 30_000;

interface ServiceResult {
  readonly kind?: unknown;
  readonly text?: unknown;
  readonly provider?: unknown;
  readonly model?: unknown;
  readonly reason?: unknown;
}

/**
 * The endpoint already writes plain sentences, but a proxy or a crash can
 * return something else. Nothing raw ever reaches the drawer.
 */
function readableReason(reason: unknown): string {
  if (typeof reason !== "string") return "The assistant service did not answer.";
  const trimmed = reason.trim();
  if (trimmed === "" || trimmed.length > 300) return "The assistant service did not answer.";
  if (/[{}[\]]|^\s*</u.test(trimmed)) return "The assistant service did not answer.";
  return trimmed;
}

export async function writeAnswer(request: {
  readonly question: string;
  readonly records: string;
  readonly allowedIds: readonly string[];
  /**
   * The person's own approval for this project's records to be sent. Without
   * it nothing is sent at all: the hosted service refuses the call, and so
   * does this function.
   */
  readonly consent: boolean;
  readonly endpoint?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<WrittenAnswer> {
  if (!request.consent) {
    return {
      kind: "unavailable",
      reason: "Nothing is sent to a model provider without your approval.",
    };
  }
  const call = request.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, TIMEOUT_MS);

  let body: ServiceResult;
  try {
    const response = await call(request.endpoint ?? "/api/assistant", {
      method: "POST",
      // The hosted service checks the CSRF token on every write; the Vercel
      // function ignores the extra header. One request shape serves both.
      headers: writeHeaders(),
      body: JSON.stringify({
        question: request.question,
        records: request.records,
        consent: true,
      }),
      signal: controller.signal,
    });
    if (!response.ok && response.status >= 500) {
      return { kind: "unavailable", reason: "The assistant service is unavailable." };
    }
    body = (await response.json()) as ServiceResult;
  } catch {
    return { kind: "unavailable", reason: "The assistant service could not be reached." };
  } finally {
    clearTimeout(timer);
  }

  if (body.kind !== "answer" || typeof body.text !== "string") {
    return { kind: "unavailable", reason: readableReason(body.reason) };
  }

  const verdict = checkAnswer(body.text, { facts: request.records, allowedIds: request.allowedIds });
  if (!verdict.ok) return { kind: "unavailable", reason: verdict.reason };

  return {
    kind: "written",
    text: body.text.trim(),
    provider: body.provider === "groq" ? "groq" : "gemini",
    model: typeof body.model === "string" ? body.model : "",
  };
}
