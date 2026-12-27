/**
 * The assistant's wording service.
 *
 * The browser never holds the API key and never calls Google directly: it
 * posts this project's own records here, and this function asks Gemini to put
 * them into words. The key lives only in GEMINI_API_KEY on the server.
 *
 * Nothing here invents a finding. The records are the only material, the
 * instruction forbids going beyond them, and the caller checks every figure
 * and identifier against the same records before showing the answer.
 */

/** A Flash model, overridable with GEMINI_MODEL when Google renames them. */
const DEFAULT_MODEL = "gemini-3.8-flash";

const API_ROOT = "https://generativelanguage.googleapis.com/v1beta";

/** Enough for a report summary with reproduction steps, and no more. */
const MAX_OUTPUT_TOKENS = 900;

/** The whole request body is this project's own text, so it is bounded. */
const MAX_BODY_CHARS = 60_000;

const INSTRUCTION = [
  "You are the assistant inside ShipCheck, a tool that tests a website against its product requirements document.",
  "You are given the records of one project: its requirements, its approved test plan, and the results of its run.",
  "Answer the question using those records only.",
  "Never invent a requirement, a test, a defect, an identifier, a count, a percentage or an amount of money.",
  "Every figure you give must appear in the records exactly as written there.",
  "If the records do not answer the question, say so plainly and name what is missing.",
  "Never claim a verdict on whether the product should ship; ShipCheck reports observations and the decision belongs to the reader.",
  "Never offer to change anything, run anything or fix anything: you can only explain what is in the records.",
  "Write in plain British English, in short paragraphs. Use the identifiers from the records when you refer to a requirement, a test or a defect.",
].join(" ");

export interface AssistantRequest {
  readonly question: string;
  readonly records: string;
}

export type AssistantResult =
  | { readonly kind: "answer"; readonly text: string; readonly model: string }
  | { readonly kind: "unavailable"; readonly reason: string };

/** Reads the request without trusting it. */
export function parseRequest(body: unknown): AssistantRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const { question, records } = body as Record<string, unknown>;
  if (typeof question !== "string" || typeof records !== "string") return null;
  const asked = question.trim();
  if (asked === "" || asked.length > 2_000) return null;
  if (records.trim() === "" || records.length > MAX_BODY_CHARS) return null;
  return { question: asked, records };
}

/** The whole prompt, so a test can read exactly what would be sent. */
export function buildPrompt(request: AssistantRequest): string {
  return [
    INSTRUCTION,
    "",
    "=== PROJECT RECORDS ===",
    request.records,
    "=== END OF RECORDS ===",
    "",
    `Question: ${request.question}`,
  ].join("\n");
}

interface GeminiCandidate {
  readonly content?: { readonly parts?: readonly { readonly text?: string }[] };
}

/** Pulls the text out of a Gemini reply, or null if it carries none. */
export function readAnswer(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const candidates = (payload as { candidates?: readonly GeminiCandidate[] }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const parts: readonly { readonly text?: string }[] = candidates[0]?.content?.parts ?? [];
  const text = parts
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  return text === "" ? null : text;
}

/**
 * Picks a Flash model that this key can actually use. Google retires and
 * renames models, so a configured name that is gone falls back to whatever the
 * key is offered rather than failing the request.
 */
export async function discoverModel(apiKey: string, fetchImpl = fetch): Promise<string | null> {
  const response = await fetchImpl(`${API_ROOT}/models`, {
    headers: { "x-goog-api-key": apiKey },
  });
  if (!response.ok) return null;
  const payload: unknown = await response.json();
  const models = (payload as { models?: readonly Record<string, unknown>[] }).models ?? [];
  const usable = models
    .map((model) => ({
      name: typeof model["name"] === "string" ? model["name"].replace(/^models\//, "") : "",
      methods: Array.isArray(model["supportedGenerationMethods"])
        ? (model["supportedGenerationMethods"] as readonly unknown[]).map(String)
        : [],
    }))
    .filter(
      (model) =>
        model.name.includes("flash") &&
        !model.name.includes("tts") &&
        !model.name.includes("image") &&
        !model.name.includes("audio") &&
        model.methods.includes("generateContent"),
    )
    .map((model) => model.name)
    .sort();
  // The highest version number among the plain Flash models, then any Flash.
  const plain = usable.filter((name) => !name.includes("preview") && !name.includes("lite"));
  return plain.at(-1) ?? usable.at(-1) ?? null;
}

/** One call to Gemini. Returns the reason instead of throwing. */
export async function askGemini(
  request: AssistantRequest,
  options: { readonly apiKey: string; readonly model: string; readonly fetchImpl?: typeof fetch },
): Promise<AssistantResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const call = async (model: string): Promise<Response> =>
    fetchImpl(`${API_ROOT}/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": options.apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: buildPrompt(request) }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: MAX_OUTPUT_TOKENS },
      }),
    });

  let model = options.model;
  let response: Response;
  try {
    response = await call(model);
    if (response.status === 404) {
      const found = await discoverModel(options.apiKey, fetchImpl);
      if (found === null) {
        return { kind: "unavailable", reason: `No Gemini Flash model is available to this key (asked for ${model}).` };
      }
      model = found;
      response = await call(model);
    }
  } catch (error) {
    return { kind: "unavailable", reason: `Gemini could not be reached: ${String(error)}` };
  }

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    return { kind: "unavailable", reason: `Gemini answered ${String(response.status)}: ${detail}` };
  }

  const text = readAnswer(await response.json());
  if (text === null) return { kind: "unavailable", reason: "Gemini returned no text." };
  return { kind: "answer", text, model };
}

function reply(result: AssistantResult, status = 200): Response {
  return new Response(JSON.stringify(result), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** The Vercel function. POST only, JSON in, JSON out, nothing stored. */
export async function POST(request: Request): Promise<Response> {
  const apiKey = process.env["GEMINI_API_KEY"] ?? "";
  if (apiKey.trim() === "") {
    return reply(
      {
        kind: "unavailable",
        reason: "No GEMINI_API_KEY is configured on this deployment, so the written answer is unavailable.",
      },
      200,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return reply({ kind: "unavailable", reason: "The request was not JSON." }, 400);
  }

  const parsed = parseRequest(body);
  if (parsed === null) {
    return reply({ kind: "unavailable", reason: "The request needs a question and this project's records." }, 400);
  }

  const model = process.env["GEMINI_MODEL"]?.trim() ?? "";
  return reply(await askGemini(parsed, { apiKey, model: model === "" ? DEFAULT_MODEL : model }));
}

export const config = { runtime: "nodejs" };
