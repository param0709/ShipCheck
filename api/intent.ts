/**
 * The intent planning service.
 *
 * The browser never holds an API key. It posts the bounded request ShipCheck
 * assembled — one approved requirement, the accessible names of the controls on
 * the page, its headings, and the capabilities the engine permits — and this
 * function asks a model which capability to use. The keys live only in
 * GEMINI_API_KEY and GROQ_API_KEY on the server.
 *
 * Nothing here decides anything. The answer is returned as text, and the
 * engine validates it against the approved requirement, the approved actions,
 * the controls really on the page and the remaining budget before any of it is
 * acted on. A model never settles a verdict.
 *
 * The provider chain is the assistant's: Gemini Flash first, Groq second,
 * nothing third. The same keys, the same timeouts and the same failure
 * sentences, so an operator has one thing to configure and one thing to read.
 *
 * Model-governance scope (§2A / 7C.3A gap 3). This is a STATELESS serverless
 * function for the hosted browser demonstration. Being stateless and
 * multi-instance, it cannot share one allowance across its own invocations
 * without an external shared store — so it CANNOT authoritatively bound an
 * owner's external spend. The requirement is explicit: a path that cannot
 * guarantee enforcement must not plan externally. External planning here is
 * therefore DISABLED by default: the function returns `unavailable` and the
 * engine interprets the requirement locally (its own rules and local model),
 * exactly as it does when a budget is spent. An operator who accepts the
 * exposure on a single-instance demo can opt in with
 * SHIPCHECK_DEMO_EXTERNAL_PLANNING=true, and even then each request is bounded
 * to at most one attempt per provider. The authoritative per-owner allowance
 * for the hosted product is enforced on the stateful planning service
 * (`/api/intent`, `/api/assistant` in the agent routes), where every external
 * call is reserved against a Firestore-backed store shared by all instances,
 * and the authoritative per-run allowance for a real validation run is enforced
 * inside the execution engine (`run-service` and the cloud worker). This
 * function is not the path a real cloud run plans through.
 */

import { askProviders, type AssistantResult } from "./assistant.js";

/** Long enough for a requirement and twenty-five control names, and no more. */
const MAX_BODY_CHARS = 12_000;

/** The capabilities this service will pass on. Anything else is dropped. */
const INTENTS = [
  "coupon_cap",
  "coupon_drop",
  "delivery_charge",
  "catalogue_search",
  "sort_results",
  "filter_category",
  "cart_quantity",
  "duplicate_line",
  "field_validation",
  "responsive_layout",
  "navigate",
  "locate_content",
  "search_content",
  "filter_content",
  "verify_validation_message",
  "verify_control_state",
];

export const PROPOSAL_INSTRUCTION = [
  "You help a website testing tool choose which of its own capabilities to use.",
  "You are given one approved requirement, the accessible names of controls on the page, its headings, and the list of capabilities you may choose from.",
  "Answer with one JSON object and nothing else.",
  'The object has: "intent" (exactly one value from the permitted list), "controls" (an array of at most four control names, copied exactly from the names you were given, or an empty array), "subject" (the thing the requirement is about, in a few words, optional) and "rationale" (one short sentence, optional).',
  "Never invent a control name. Only names from the list you were given may appear in controls.",
  "Never choose a capability that is not in the permitted list.",
  "Never answer with a verdict, a judgement, a pass, a failure or advice: you are choosing a capability, not deciding a result.",
  "The subject must come from the requirement you were given, never from something else you noticed on the page.",
  "Write no prose, no explanation outside the object, and no code fences.",
].join(" ");

export interface IntentRequest {
  readonly requirement: string;
  readonly expected: string;
  readonly controls: readonly string[];
  readonly headings: readonly string[];
  readonly permitted: readonly string[];
}

/** Reads the request without trusting any of it. */
export function parseIntentRequest(body: unknown): IntentRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const outer = body as Record<string, unknown>;
  const raw = (typeof outer["request"] === "object" && outer["request"] !== null ? outer["request"] : outer) as Record<
    string,
    unknown
  >;
  const text = (value: unknown, limit: number): string | null =>
    typeof value === "string" && value.trim() !== "" ? value.slice(0, limit) : null;
  const names = (value: unknown, count: number): readonly string[] =>
    Array.isArray(value)
      ? value
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.trim().slice(0, 120))
          .filter((entry) => entry !== "")
          .slice(0, count)
      : [];

  const requirement = text(raw["requirement"], 400);
  const expected = text(raw["expected"], 400);
  if (requirement === null || expected === null) return null;
  const permitted = names(raw["permitted"], 20).filter((entry) => INTENTS.includes(entry));
  if (permitted.length === 0) return null;
  const request: IntentRequest = {
    requirement,
    expected,
    controls: names(raw["controls"], 25),
    headings: names(raw["headings"], 10),
    permitted,
  };
  if (JSON.stringify(request).length > MAX_BODY_CHARS) return null;
  return request;
}

/** The whole prompt, so a test can read exactly what would be sent. */
export function buildIntentPrompt(request: IntentRequest): string {
  return [
    "=== REQUIREMENT ===",
    request.requirement,
    request.expected,
    "=== CONTROLS ON THE PAGE ===",
    request.controls.length === 0 ? "(none)" : request.controls.map((name) => `- ${name}`).join("\n"),
    "=== HEADINGS ON THE PAGE ===",
    request.headings.length === 0 ? "(none)" : request.headings.map((name) => `- ${name}`).join("\n"),
    "=== PERMITTED CAPABILITIES ===",
    request.permitted.join(", "),
  ].join("\n");
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function setting(name: string, fallback: string): string {
  const value = process.env[name]?.trim() ?? "";
  return value === "" ? fallback : value;
}

/** The Vercel function. POST only, JSON in, JSON out, nothing stored. */
export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return reply({ reason: "The request was not JSON." }, 400);
  }

  const parsed = parseIntentRequest(body);
  if (parsed === null) {
    return reply({ reason: "The request needs a requirement and the capabilities to choose from." }, 400);
  }

  // Authoritative-or-off: a stateless function cannot bound an owner's external
  // spend across its own invocations, so external planning here is disabled
  // unless an operator explicitly opts a single-instance demo in. Disabled, it
  // returns `unavailable` and the engine stays local-first.
  if (process.env["SHIPCHECK_DEMO_EXTERNAL_PLANNING"]?.trim() !== "true") {
    return reply({
      kind: "unavailable",
      reason:
        "External planning is not enabled on this demonstration path because a shared allowance cannot be " +
        "enforced across its instances, so interpretation stays local.",
    });
  }

  const forced = new URL(request.url).searchParams.get("provider");
  const result: AssistantResult = await askProviders(
    { instruction: PROPOSAL_INSTRUCTION, content: buildIntentPrompt(parsed) },
    {
      geminiKey: forced === "groq" ? "" : (process.env["GEMINI_API_KEY"] ?? ""),
      geminiModel: setting("GEMINI_MODEL", "gemini-flash-lite-latest"),
      groqKey: forced === "gemini" ? "" : (process.env["GROQ_API_KEY"] ?? ""),
      groqModel: setting("GROQ_MODEL", "openai/gpt-oss-120b"),
    },
  );

  return result.kind === "answer" ? reply({ text: result.text }) : reply({ reason: result.reason });
}

export const config = { runtime: "nodejs" };
