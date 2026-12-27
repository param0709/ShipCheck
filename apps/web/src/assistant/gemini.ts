import { checkAnswer } from "@shipcheck/intelligence";

/**
 * The browser's half of the written answer. It posts this project's records
 * to ShipCheck's own endpoint, which holds the API key; the key is never in
 * this bundle and never in the repository. Whatever comes back is checked
 * against the same records before it is shown.
 */

export type WrittenAnswer =
  | { readonly kind: "written"; readonly text: string; readonly model: string }
  | { readonly kind: "unavailable"; readonly reason: string };

const TIMEOUT_MS = 30_000;

interface ServiceResult {
  readonly kind?: unknown;
  readonly text?: unknown;
  readonly model?: unknown;
  readonly reason?: unknown;
}

export async function writeAnswer(request: {
  readonly question: string;
  readonly records: string;
  readonly allowedIds: readonly string[];
  readonly endpoint?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<WrittenAnswer> {
  const call = request.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, TIMEOUT_MS);

  let body: ServiceResult;
  try {
    const response = await call(request.endpoint ?? "/api/assistant", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: request.question, records: request.records }),
      signal: controller.signal,
    });
    if (!response.ok && response.status >= 500) {
      return { kind: "unavailable", reason: `The assistant service answered ${String(response.status)}.` };
    }
    body = (await response.json()) as ServiceResult;
  } catch {
    return { kind: "unavailable", reason: "The assistant service could not be reached." };
  } finally {
    clearTimeout(timer);
  }

  if (body.kind !== "answer" || typeof body.text !== "string") {
    return {
      kind: "unavailable",
      reason: typeof body.reason === "string" ? body.reason : "The assistant service returned no answer.",
    };
  }

  const verdict = checkAnswer(body.text, { facts: request.records, allowedIds: request.allowedIds });
  if (!verdict.ok) return { kind: "unavailable", reason: verdict.reason };

  return {
    kind: "written",
    text: body.text.trim(),
    model: typeof body.model === "string" ? body.model : "Gemini",
  };
}
