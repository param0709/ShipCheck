/**
 * The optional local model. ShipCheck never downloads weights, never asks for
 * a key and never sends project text anywhere but a llama.cpp service the
 * person started themselves on loopback. Anything the model writes is checked
 * against the facts it was given; if a single number or citation is not in
 * them, the answer is dropped and the verified retrieval answer is used.
 */

export interface LocalModelOptions {
  /** A loopback address only, such as http://127.0.0.1:8080. */
  readonly endpoint: string;
  readonly timeoutMs?: number;
  readonly maxPromptChars?: number;
}

export interface LocalModelStatus {
  readonly available: boolean;
  readonly detail: string;
  readonly model?: string;
}

export interface GroundedRequest extends LocalModelOptions {
  readonly question: string;
  /** The only facts the model may use, already verified. */
  readonly facts: string;
  /** The only identifiers it may cite. */
  readonly allowedIds: readonly string[];
}

export type GroundedResult =
  | { readonly kind: "generated"; readonly text: string }
  | { readonly kind: "rejected"; readonly reason: string };

const DEFAULT_TIMEOUT = 8_000;
const DEFAULT_PROMPT_CHARS = 6_000;
const MAX_OUTPUT_CHARS = 1_200;

export function isLoopback(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
  } catch {
    return false;
  }
}

async function fetchWithDeadline(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Says whether a local service is there. It is never started automatically. */
export async function probeLocalModel(options: LocalModelOptions): Promise<LocalModelStatus> {
  if (!isLoopback(options.endpoint)) {
    return { available: false, detail: "Only a service on this machine (127.0.0.1) can be used." };
  }
  try {
    const response = await fetchWithDeadline(
      new URL("/v1/models", options.endpoint).toString(),
      { method: "GET" },
      options.timeoutMs ?? DEFAULT_TIMEOUT,
    );
    if (!response.ok) {
      return { available: false, detail: `The service answered ${String(response.status)}.` };
    }
    const body = (await response.json()) as { data?: { id?: string }[] };
    const model = body.data?.[0]?.id;
    return {
      available: true,
      detail: "A local model is answering on loopback. Nothing leaves this machine.",
      ...(model === undefined ? {} : { model }),
    };
  } catch (error) {
    return {
      available: false,
      detail:
        error instanceof Error && error.name === "AbortError"
          ? "The local service did not answer in time."
          : "No local model service is running. Start llama.cpp on loopback to switch this on.",
    };
  }
}

/** Every number in the answer must be one the facts already state. */
export function numbersAreGrounded(text: string, facts: string): boolean {
  const numbers = [...text.matchAll(/\d[\d,.]*/gu)].map((match) => match[0].replace(/[.,]$/u, ""));
  const haystack = facts.replace(/[,]/gu, "");
  return numbers.every((number) => haystack.includes(number.replace(/[,]/gu, "")));
}

/** It may only name identifiers that exist in this project. */
export function citationsAreKnown(text: string, allowedIds: readonly string[]): boolean {
  const ids = [...text.matchAll(/\b(?:TC|R|DEF-)\d+[a-z]?\b/gu)].map((match) => match[0]);
  return ids.every((id) => allowedIds.includes(id));
}

export async function generateGrounded(request: GroundedRequest): Promise<GroundedResult> {
  if (!isLoopback(request.endpoint)) {
    return { kind: "rejected", reason: "The endpoint is not on this machine." };
  }
  const facts = request.facts.slice(0, request.maxPromptChars ?? DEFAULT_PROMPT_CHARS);
  const prompt = [
    "You explain a software validation report. Use only the facts below.",
    "Do not guess, do not advise whether to release, and cite only the identifiers given.",
    `Facts:\n${facts}`,
    `Question: ${request.question}`,
  ].join("\n\n");

  let text: string;
  try {
    const response = await fetchWithDeadline(
      new URL("/v1/chat/completions", request.endpoint).toString(),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: prompt }],
          temperature: 0,
          max_tokens: 320,
        }),
      },
      request.timeoutMs ?? DEFAULT_TIMEOUT,
    );
    if (!response.ok) {
      return { kind: "rejected", reason: `The local service answered ${String(response.status)}.` };
    }
    const body = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    text = body.choices?.[0]?.message?.content ?? "";
  } catch (error) {
    return {
      kind: "rejected",
      reason:
        error instanceof Error && error.name === "AbortError"
          ? "The local model did not answer in time."
          : "The local model could not be reached.",
    };
  }

  const trimmed = text.trim();
  if (trimmed === "") return { kind: "rejected", reason: "The local model returned nothing." };
  if (trimmed.length > MAX_OUTPUT_CHARS) {
    return { kind: "rejected", reason: "The local model wrote more than an answer should be." };
  }
  if (!citationsAreKnown(trimmed, request.allowedIds)) {
    return { kind: "rejected", reason: "The local model cited something this project does not have." };
  }
  if (!numbersAreGrounded(trimmed, facts)) {
    return { kind: "rejected", reason: "The local model used a figure that was not measured." };
  }
  if (/\b(should|recommend|ready to (ship|release)|go\/no-go|safe to)\b/iu.test(trimmed)) {
    return { kind: "rejected", reason: "The local model offered advice rather than a reading." };
  }
  return { kind: "generated", text: trimmed };
}
