/**
 * The assistant's wording service.
 *
 * The browser never holds an API key and never calls a model provider
 * directly: it posts this project's own records here, and this function asks
 * a model to put them into words. The keys live only in GEMINI_API_KEY and
 * GROQ_API_KEY on the server.
 *
 * Two providers are tried in order, because a busy model is an ordinary
 * event rather than an exception. Gemini Flash first; Groq second when
 * Gemini is rate limited, overloaded, slow or down. If neither answers, the
 * caller still has the records answer, which needs no model at all.
 *
 * Nothing here invents a finding. The records are the only material, the
 * instruction forbids going beyond them, and the caller checks every figure
 * and identifier against the same records before showing the answer.
 */

/**
 * The cheapest Flash model, and the one this project's key is actually
 * served: the full Flash model answers 429 on a free-tier key, which costs a
 * wasted call and a model lookup before the handover. Override it with
 * GEMINI_MODEL on a key with a larger quota.
 */
const DEFAULT_GEMINI_MODEL = "gemini-flash-lite-latest";

/** Groq's open-weight model, overridable with GROQ_MODEL. */
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

const GEMINI_ROOT = "https://generativelanguage.googleapis.com/v1beta";
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

/** Enough for a report summary with reproduction steps, and no more. */
const MAX_OUTPUT_TOKENS = 900;

/** The whole request body is this project's own text, so it is bounded. */
const MAX_BODY_CHARS = 60_000;

/** One provider gets this long before the next one is tried. */
const PROVIDER_TIMEOUT_MS = 20_000;

/**
 * The provider's own words, kept to the server's log where an operator can
 * read them. Nothing from here is ever returned to the browser.
 */
function logFailure(provider: Provider, status: number | null, detail: string): void {
  const head = detail.replace(/\s+/gu, " ").slice(0, 300);
  console.error(`[assistant] ${provider} ${status === null ? "timeout/network" : String(status)}: ${head}`);
}

const INSTRUCTION = [
  "You are the assistant inside ShipCheck, a tool that tests a website against its product requirements document.",
  "You are given the records of one project: its requirements, its approved test plan, and the results of its run.",
  "Answer the question using those records only.",
  "Never invent a requirement, a test, a defect, an identifier, a count, a percentage or an amount of money.",
  "Every figure you give must appear in the records exactly as written there.",
  "An unchecked test is neither a pass nor a failure: it is a check that could not be completed, and the records give the reason. Never call an unchecked test passed, failed, or skipped by choice.",
  "If the records do not answer the question, say so plainly and name what is missing.",
  "Never claim a verdict on whether the product should ship; ShipCheck reports observations and the decision belongs to the reader.",
  "Never offer to change anything, run anything or fix anything: you can only explain what is in the records.",
  "Write in plain British English, in short paragraphs. Use the identifiers from the records when you refer to a requirement, a test or a defect.",
  "Write plain text only. The answer is shown as it is written, so use no Markdown: no asterisks, no bold, no headings, no bullet characters and no tables.",
].join(" ");

export type Provider = "gemini" | "groq";

export interface AssistantRequest {
  readonly question: string;
  readonly records: string;
}

/**
 * Any bounded piece of work for a model: what it is told, and what it is given.
 * The assistant's own request is one of these once it has been turned into a
 * prompt; the intent planner builds its own. Both travel the same two
 * providers, with the same keys, timeouts and failure sentences.
 */
export interface ModelTask {
  readonly instruction: string;
  readonly content: string;
  /** How long an answer may be. A proposal needs far less than a summary. */
  readonly maxOutputTokens?: number;
}

/** One shape for the providers, whichever kind of work arrived. */
function asTask(input: AssistantRequest | ModelTask): ModelTask {
  if ("instruction" in input) return input;
  // The instruction travels as the system instruction, so the records and the
  // question are the content: the same material, said once rather than twice.
  return { instruction: INSTRUCTION, content: recordsBlock(input) };
}

/** The records and the question, without the instruction around them. */
function recordsBlock(request: AssistantRequest): string {
  return [
    "=== PROJECT RECORDS ===",
    request.records,
    "=== END OF RECORDS ===",
    "",
    `Question: ${request.question}`,
  ].join("\n");
}

export type ProviderResult =
  | { readonly kind: "answer"; readonly text: string; readonly provider: Provider; readonly model: string }
  /** Worth trying the next provider: busy, slow, broken or not configured. */
  | { readonly kind: "retryable"; readonly reason: string };

export type AssistantResult =
  | { readonly kind: "answer"; readonly text: string; readonly provider: Provider; readonly model: string }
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
  return [INSTRUCTION, "", recordsBlock(request)].join("\n");
}

/**
 * What a reader is told when a provider does not answer. Status codes, error
 * bodies and stack traces stay on the server; the person gets a sentence.
 */
export function describeFailure(provider: Provider, status: number | null): string {
  const name = provider === "gemini" ? "Gemini" : "Groq";
  if (status === null) return `${name} did not answer in time.`;
  if (status === 429) return `${name} is rate limited right now.`;
  if (status === 500 || status === 502 || status === 503 || status === 504) return `${name} is busy right now.`;
  if (status === 401 || status === 403) return `${name} refused the key configured for this deployment.`;
  if (status === 404) return `The ${name} model configured for this deployment was not found.`;
  return `${name} could not answer this time.`;
}

interface GeminiCandidate {
  readonly content?: { readonly parts?: readonly { readonly text?: string }[] };
}

/** Pulls the text out of a Gemini reply, or null if it carries none. */
export function readGeminiAnswer(payload: unknown): string | null {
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

/** Pulls the text out of an OpenAI-shaped reply, which is what Groq speaks. */
export function readChatAnswer(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const choices = (payload as { choices?: readonly { message?: { content?: unknown } }[] }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const content = choices[0]?.message?.content;
  if (typeof content !== "string") return null;
  const text = content.trim();
  return text === "" ? null : text;
}

async function withDeadline(
  call: (signal: AbortSignal) => Promise<Response>,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await call(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Picks a Flash model that this key can actually use. Google retires and
 * renames models, so a configured name that is gone falls back to whatever
 * the key is offered rather than failing the request.
 */
export async function discoverGeminiModel(
  apiKey: string,
  fetchImpl = fetch,
  options: { readonly preferLite?: boolean } = {},
): Promise<string | null> {
  const response = await fetchImpl(`${GEMINI_ROOT}/models`, { headers: { "x-goog-api-key": apiKey } });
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
  const stable = usable.filter((name) => !name.includes("preview"));
  const plain = stable.filter((name) => !name.includes("lite"));
  const lite = stable.filter((name) => name.includes("lite"));
  // A rate limit is usually the quota on the larger model, so the smaller one
  // is the better second try; otherwise the newest full Flash model wins.
  const order = options.preferLite === true ? [lite, plain] : [plain, lite];
  return order[0]?.at(-1) ?? order[1]?.at(-1) ?? usable.at(-1) ?? null;
}

export interface ProviderOptions {
  readonly apiKey: string;
  readonly model: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

/** One call to Gemini, with one model substitution if the name is gone. */
export async function askGemini(
  input: AssistantRequest | ModelTask,
  options: ProviderOptions,
): Promise<ProviderResult> {
  const task = asTask(input);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? PROVIDER_TIMEOUT_MS;
  const call = async (model: string): Promise<Response> =>
    withDeadline(
      (signal) =>
        fetchImpl(`${GEMINI_ROOT}/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": options.apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: task.instruction }] },
            contents: [{ role: "user", parts: [{ text: task.content }] }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: task.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
            },
          }),
          signal,
        }),
      timeoutMs,
    );

  let model = options.model;
  let response: Response;
  try {
    response = await call(model);
    // A renamed model, or one under load: both are answered by asking which
    // models this key can actually use and trying a different Flash once.
    if (response.status === 404 || response.status === 429 || response.status >= 500) {
      const found = await discoverGeminiModel(options.apiKey, fetchImpl, {
        preferLite: response.status === 429,
      });
      if (found !== null && found !== model) {
        model = found;
        response = await call(model);
      }
    }
  } catch (error) {
    logFailure("gemini", null, String(error));
    return { kind: "retryable", reason: describeFailure("gemini", null) };
  }

  if (!response.ok) {
    logFailure("gemini", response.status, await response.text());
    return { kind: "retryable", reason: describeFailure("gemini", response.status) };
  }

  const text = readGeminiAnswer(await response.json());
  if (text === null) return { kind: "retryable", reason: "Gemini returned no text." };
  return { kind: "answer", text, provider: "gemini", model };
}

/** One call to Groq, which speaks the OpenAI chat shape. */
export async function askGroq(
  input: AssistantRequest | ModelTask,
  options: ProviderOptions,
): Promise<ProviderResult> {
  const task = asTask(input);
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await withDeadline(
      (signal) =>
        fetchImpl(GROQ_URL, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify({
            model: options.model,
            temperature: 0.2,
            max_completion_tokens: task.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
            messages: [
              { role: "system", content: task.instruction },
              { role: "user", content: task.content },
            ],
          }),
          signal,
        }),
      options.timeoutMs ?? PROVIDER_TIMEOUT_MS,
    );
  } catch (error) {
    logFailure("groq", null, String(error));
    return { kind: "retryable", reason: describeFailure("groq", null) };
  }

  if (!response.ok) {
    logFailure("groq", response.status, await response.text());
    return { kind: "retryable", reason: describeFailure("groq", response.status) };
  }

  const text = readChatAnswer(await response.json());
  if (text === null) return { kind: "retryable", reason: "Groq returned no text." };
  return { kind: "answer", text, provider: "groq", model: options.model };
}

export interface ChainConfig {
  readonly geminiKey: string;
  readonly geminiModel: string;
  readonly groqKey: string;
  readonly groqModel: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

/**
 * Gemini, then Groq, then nothing. Both reasons are reported when both were
 * tried, so the person is told what happened rather than left with silence.
 */
export async function askProviders(
  input: AssistantRequest | ModelTask,
  config: ChainConfig,
): Promise<AssistantResult> {
  const request = asTask(input);
  const reasons: string[] = [];
  const shared = {
    ...(config.fetchImpl === undefined ? {} : { fetchImpl: config.fetchImpl }),
    ...(config.timeoutMs === undefined ? {} : { timeoutMs: config.timeoutMs }),
  };

  if (config.geminiKey.trim() === "") {
    reasons.push("Gemini is not configured on this deployment.");
  } else {
    const result = await askGemini(request, {
      apiKey: config.geminiKey,
      model: config.geminiModel,
      ...shared,
    });
    if (result.kind === "answer") return result;
    reasons.push(result.reason);
  }

  if (config.groqKey.trim() === "") {
    reasons.push("Groq is not configured on this deployment.");
  } else {
    const result = await askGroq(request, {
      apiKey: config.groqKey,
      model: config.groqModel,
      ...shared,
    });
    if (result.kind === "answer") return result;
    reasons.push(result.reason);
  }

  return { kind: "unavailable", reason: reasons.join(" ") };
}

function reply(result: AssistantResult, status = 200): Response {
  return new Response(JSON.stringify(result), {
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
    return reply({ kind: "unavailable", reason: "The request was not JSON." }, 400);
  }

  const parsed = parseRequest(body);
  if (parsed === null) {
    return reply(
      { kind: "unavailable", reason: "The request needs a question and this project's records." },
      400,
    );
  }

  // A check can ask for one provider on purpose, to prove on the deployment
  // itself that the handover works, rather than only in a unit test.
  const forced = new URL(request.url).searchParams.get("provider");

  return reply(
    await askProviders(parsed, {
      geminiKey: forced === "groq" ? "" : (process.env["GEMINI_API_KEY"] ?? ""),
      geminiModel: setting("GEMINI_MODEL", DEFAULT_GEMINI_MODEL),
      groqKey: forced === "gemini" ? "" : (process.env["GROQ_API_KEY"] ?? ""),
      groqModel: setting("GROQ_MODEL", DEFAULT_GROQ_MODEL),
    }),
  );
}

export const config = { runtime: "nodejs" };
