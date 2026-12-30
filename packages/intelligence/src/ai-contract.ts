/**
 * The contract between ShipCheck's pages and its model endpoints.
 *
 * One module, used by the browser that calls and by the server that answers,
 * so the two cannot drift apart. Three rules shape it:
 *
 *  - The model's instructions and the capabilities it may choose from live
 *    here, on the server's side of the call. A page sends facts, never a
 *    prompt: a client-supplied instruction is ignored, not obeyed.
 *  - Every request carries the person's own consent. Without it, nothing is
 *    sent to a provider and the answer says so.
 *  - Every request is bounded, and every field is read without trusting it.
 */

/** The capabilities a proposal may name. Anything else is dropped. */
export const INTENT_CAPABILITIES: readonly string[] = [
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

/** Long enough for a requirement and twenty-five control names, and no more. */
export const MAX_INTENT_CHARS = 12_000;
export const MAX_QUESTION_CHARS = 2_000;
export const MAX_RECORDS_CHARS = 12_000;

export const PROPOSAL_INSTRUCTION = [
  "You help a website testing tool choose which of its own capabilities to use.",
  "You are given one approved requirement, the accessible names of controls on the page, its headings, and the list of capabilities you may choose from.",
  "Answer with one JSON object and nothing else.",
  'The object has: "intent" (exactly one value from the permitted list), "controls" (an array of at most four control names, copied exactly from the names you were given, or an empty array), "subject" (the thing the requirement is about, in a few words, optional) and "rationale" (one short sentence, optional).',
  "Never invent a control name. Only names from the list you were given may appear in controls.",
  "Never choose a capability that is not in the permitted list.",
  "Never answer with a verdict, a judgement, a pass, a failure or advice: you are choosing a capability, not deciding a result.",
  "The subject must come from the requirement you were given, never from something else you noticed on the page.",
  'If no permitted capability fits the requirement, answer {"intent":"locate_content","controls":[]} only when the requirement really is about content being visible; otherwise answer with the closest permitted capability and no controls.',
  "Write no prose, no explanation outside the object, and no code fences.",
].join(" ");

export const RECOVERY_INSTRUCTION = [
  "You help a website testing tool recover after a check stopped without a result.",
  "You are given one approved requirement, why the last attempt stopped, the page's headings, and a numbered list of safe moves the tool has already checked.",
  "Answer with one JSON object and nothing else.",
  'The object has: "choice" (exactly one id from the list of moves, copied exactly) and "why" (one short sentence, optional).',
  "Choose the move most likely to reach the evidence the requirement talks about, judged only from the names and headings you were given.",
  "Never invent an id, a control, a page or a value. Never answer with a verdict, a pass, a failure or a judgement of the website.",
  "Write no prose outside the object, and no code fences.",
].join(" ");

export const ASSISTANT_INSTRUCTION = [
  "You are ShipCheck's reporting assistant.",
  "Answer only from the project records given to you, and say plainly when the records do not say.",
  "Never give a go or no-go verdict, and never say whether something is ready to ship.",
  "Never offer to change anything, run anything or fix anything: you can only explain what is in the records.",
  "Write in plain British English, in short paragraphs. Use the identifiers from the records.",
  "Write plain text only: no Markdown, no asterisks, no headings, no bullet characters and no tables.",
].join(" ");

export interface IntentRequest {
  readonly requirement: string;
  readonly expected: string;
  readonly controls: readonly string[];
  readonly headings: readonly string[];
  readonly permitted: readonly string[];
}

export interface AssistantRequest {
  readonly question: string;
  readonly records: string;
}

/** What every model endpoint answers. A page needs no other shape. */
export type ModelAnswer =
  | { readonly kind: "answer"; readonly text: string; readonly provider: string; readonly model: string }
  | { readonly kind: "unavailable"; readonly reason: string };

function text(value: unknown, limit: number): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.slice(0, limit) : null;
}

function names(value: unknown, count: number, length = 120): readonly string[] {
  return Array.isArray(value)
    ? value
        .filter((entry): entry is string => typeof entry === "string")
        .map((entry) => entry.trim().slice(0, length))
        .filter((entry) => entry !== "")
        .slice(0, count)
    : [];
}

/** Whether this body carries the person's own consent. Nothing else counts. */
export function hasConsent(body: unknown): boolean {
  return (body as { consent?: unknown } | null)?.consent === true;
}

/**
 * Reads an intent request without trusting any of it. A body may carry the
 * request at the top level or under `request`; either way, only these fields
 * are read, and an instruction sent by a client is ignored.
 */
export function parseIntentRequest(body: unknown): IntentRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const outer = body as Record<string, unknown>;
  const raw = (
    typeof outer["request"] === "object" && outer["request"] !== null ? outer["request"] : outer
  ) as Record<string, unknown>;

  const requirement = text(raw["requirement"], 400);
  const expected = text(raw["expected"], 400);
  if (requirement === null || expected === null) return null;
  const permitted = names(raw["permitted"], 20).filter((entry) => INTENT_CAPABILITIES.includes(entry));
  if (permitted.length === 0) return null;
  const request: IntentRequest = {
    requirement,
    expected,
    controls: names(raw["controls"], 25),
    headings: names(raw["headings"], 10),
    permitted,
  };
  if (JSON.stringify(request).length > MAX_INTENT_CHARS) return null;
  return request;
}

export function parseAssistantRequest(body: unknown): AssistantRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const raw = body as Record<string, unknown>;
  const question = text(raw["question"], MAX_QUESTION_CHARS);
  const records = text(raw["records"], MAX_RECORDS_CHARS);
  if (question === null || records === null) return null;
  return { question, records };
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

export function buildAssistantPrompt(request: AssistantRequest): string {
  return [
    "=== PROJECT RECORDS ===",
    request.records,
    "=== END OF RECORDS ===",
    "",
    `Question: ${request.question}`,
  ].join("\n");
}
