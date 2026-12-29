import { describe, expect, it } from "vitest";

import {
  askGemini,
  askGroq,
  askProviders,
  buildPrompt,
  describeFailure,
  discoverGeminiModel,
  parseRequest,
  readChatAnswer,
  readGeminiAnswer,
} from "../api/assistant.js";
import { checkAnswer, citationsAreKnown, numbersAreGrounded } from "@shipcheck/intelligence";
import { writeAnswer } from "../apps/web/src/assistant/writer.js";

const RECORDS = [
  "PROJECT: VoltCart",
  "REQUIREMENTS",
  "  R01 [business_rules] Cap the SAVE10 discount at ₹200.",
  "TEST PLAN",
  "  TC01 [selected] Cap the SAVE10 discount at ₹200",
  "RESULTS",
  "  summary: 4 of 18 tests passed and 12 failed.",
  "  DEFECT DEF-01 [high] The discount was ₹300",
].join("\n");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("the assistant request", () => {
  it("takes a question with records and nothing else", () => {
    expect(parseRequest({ question: "What failed?", records: RECORDS })).toEqual({
      question: "What failed?",
      records: RECORDS,
    });
    expect(parseRequest({ question: "   ", records: RECORDS })).toBeNull();
    expect(parseRequest({ question: "What failed?" })).toBeNull();
    expect(parseRequest({ question: "What failed?", records: "" })).toBeNull();
    expect(parseRequest("What failed?")).toBeNull();
    expect(parseRequest({ question: "x".repeat(2_001), records: RECORDS })).toBeNull();
    expect(parseRequest({ question: "What failed?", records: "x".repeat(60_001) })).toBeNull();
  });

  it("sends the records and the instruction that bounds them", () => {
    const prompt = buildPrompt({ question: "Summarise the report to me", records: RECORDS });
    expect(prompt).toContain("Summarise the report to me");
    expect(prompt).toContain("DEFECT DEF-01");
    expect(prompt).toContain("Never invent");
    expect(prompt).toContain("Never claim a verdict");
  });
});

describe("one call to Gemini", () => {
  it("returns the model's words when the call succeeds", async () => {
    let seen: { url: string; body: string; key: string } | null = null;
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen = {
        url: String(url),
        body: String(init?.body ?? ""),
        key: String((init?.headers as Record<string, string>)["x-goog-api-key"]),
      };
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "4 of 18 tests passed." }] } }] });
    }) as unknown as typeof fetch;

    const result = await askGemini(
      { question: "Summarise the report to me", records: RECORDS },
      { apiKey: "test-key", model: "gemini-3.8-flash", fetchImpl },
    );

    expect(result).toEqual({
      kind: "answer",
      text: "4 of 18 tests passed.",
      provider: "gemini",
      model: "gemini-3.8-flash",
    });
    expect(seen).not.toBeNull();
    const call = seen as unknown as { url: string; body: string; key: string };
    expect(call.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent",
    );
    // The key travels in the header, never in the address.
    expect(call.url).not.toContain("test-key");
    expect(call.key).toBe("test-key");
    expect(call.body).toContain("Summarise the report to me");
  });

  it("finds another Flash model when the configured one is gone", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL) => {
      const address = String(url);
      asked.push(address);
      if (address.endsWith("/models")) {
        return jsonResponse({
          models: [
            { name: "models/gemini-3.6-flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-3.8-flash-tts", supportedGenerationMethods: ["generateContent"] },
            { name: "models/text-embedding-5", supportedGenerationMethods: ["embedContent"] },
          ],
        });
      }
      if (address.includes("gemini-9-flash")) return jsonResponse({ error: "not found" }, 404);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "An answer." }] } }] });
    }) as unknown as typeof fetch;

    const result = await askGemini(
      { question: "What failed?", records: RECORDS },
      { apiKey: "k", model: "gemini-9-flash", fetchImpl },
    );

    expect(result).toEqual({
      kind: "answer",
      text: "An answer.",
      provider: "gemini",
      model: "gemini-3.8-flash",
    });
    expect(asked.some((address) => address.endsWith("/models"))).toBe(true);
  });

  it("says what went wrong instead of throwing", async () => {
    const failing = (async () => jsonResponse({ error: "quota" }, 429)) as unknown as typeof fetch;
    const result = await askGemini(
      { question: "What failed?", records: RECORDS },
      { apiKey: "k", model: "gemini-3.8-flash", fetchImpl: failing },
    );
    expect(result).toEqual({ kind: "retryable", reason: "Gemini is rate limited right now." });

    const broken = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const offline = await askGemini(
      { question: "What failed?", records: RECORDS },
      { apiKey: "k", model: "gemini-3.8-flash", fetchImpl: broken },
    );
    expect(offline.kind).toBe("retryable");
  });

  it("reads nothing out of an empty reply, and lists no model when the key is refused", async () => {
    expect(readGeminiAnswer({ candidates: [] })).toBeNull();
    expect(readGeminiAnswer({ candidates: [{ content: { parts: [{ text: "  " }] } }] })).toBeNull();
    expect(readChatAnswer({ choices: [{ message: { content: "  " } }] })).toBeNull();
    expect(readChatAnswer({ choices: [{ message: { content: "Groq wrote this." } }] })).toBe(
      "Groq wrote this.",
    );
    const refused = (async () => jsonResponse({ error: "bad key" }, 403)) as unknown as typeof fetch;
    expect(await discoverGeminiModel("k", refused)).toBeNull();
  });
});

describe("the provider chain", () => {
  const request = { question: "What failed?", records: RECORDS };

  it("hands over to Groq when Gemini is overloaded, and says who answered", async () => {
    const seen: { url: string; auth: string; body: string }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      const address = String(url);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seen.push({ url: address, auth: headers["authorization"] ?? "", body: String(init?.body ?? "") });
      if (address.includes("generativelanguage")) {
        return jsonResponse({ error: { code: 503, status: "UNAVAILABLE" } }, 503);
      }
      return jsonResponse({ choices: [{ message: { content: "12 failed, and DEF-01 is the worst." } }] });
    }) as unknown as typeof fetch;

    const result = await askProviders(request, {
      geminiKey: "g",
      geminiModel: "gemini-3.8-flash",
      groqKey: "q",
      groqModel: "openai/gpt-oss-120b",
      fetchImpl,
    });

    expect(result).toEqual({
      kind: "answer",
      text: "12 failed, and DEF-01 is the worst.",
      provider: "groq",
      model: "openai/gpt-oss-120b",
    });
    // Gemini is asked, then asked which models it has, then Groq is asked.
    expect(seen).toHaveLength(3);
    expect(seen.at(-1)?.url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(seen.at(-1)?.auth).toBe("Bearer q");
    expect(seen.at(-1)?.body).toContain("DEFECT DEF-01");
  });

  it("hands over on a timeout as well as on a status", async () => {
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes("generativelanguage")) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        });
      }
      return jsonResponse({ choices: [{ message: { content: "Groq answered." } }] });
    }) as unknown as typeof fetch;

    const result = await askProviders(request, {
      geminiKey: "g",
      geminiModel: "m",
      groqKey: "q",
      groqModel: "openai/gpt-oss-120b",
      fetchImpl,
      timeoutMs: 20,
    });
    expect(result.kind).toBe("answer");
    if (result.kind === "answer") expect(result.provider).toBe("groq");
  });

  it("keeps Gemini first when Gemini answers", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      asked.push(String(url));
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "Gemini answered." }] } }] });
    }) as unknown as typeof fetch;

    const result = await askProviders(request, {
      geminiKey: "g",
      geminiModel: "gemini-3.8-flash",
      groqKey: "q",
      groqModel: "openai/gpt-oss-120b",
      fetchImpl,
    });
    expect(result.kind).toBe("answer");
    if (result.kind === "answer") expect(result.provider).toBe("gemini");
    expect(asked.every((address) => !address.includes("groq"))).toBe(true);
  });

  it("falls through to the records when neither provider can answer", async () => {
    const fetchImpl = (async () => jsonResponse({ error: "busy" }, 503)) as unknown as typeof fetch;
    const result = await askProviders(request, {
      geminiKey: "g",
      geminiModel: "m",
      groqKey: "q",
      groqModel: "openai/gpt-oss-120b",
      fetchImpl,
    });
    expect(result).toEqual({
      kind: "unavailable",
      reason: "Gemini is busy right now. Groq is busy right now.",
    });
  });

  it("says a provider is missing rather than calling it", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ choices: [{ message: { content: "Groq answered." } }] })) as unknown as typeof fetch;
    const result = await askProviders(request, {
      geminiKey: "",
      geminiModel: "m",
      groqKey: "q",
      groqModel: "openai/gpt-oss-120b",
      fetchImpl,
    });
    expect(result.kind).toBe("answer");
    if (result.kind === "answer") expect(result.provider).toBe("groq");
  });

  it("carries no status code or error body into what a reader sees", () => {
    expect(describeFailure("gemini", 503)).toBe("Gemini is busy right now.");
    expect(describeFailure("gemini", 429)).toBe("Gemini is rate limited right now.");
    expect(describeFailure("groq", null)).toBe("Groq did not answer in time.");
    expect(describeFailure("groq", 401)).toBe("Groq refused the key configured for this deployment.");
    for (const status of [401, 403, 404, 429, 500, 503, 504, 418]) {
      const sentence = describeFailure("gemini", status);
      expect(sentence).not.toMatch(/\d/);
      expect(sentence).not.toMatch(/[{}]/);
    }
  });

  it("tries another Flash model before leaving Gemini for Groq", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const address = String(url);
      asked.push(address);
      if (address.endsWith("/models")) {
        return jsonResponse({
          models: [
            { name: "models/gemini-3.6-flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
          ],
        });
      }
      if (address.includes("gemini-3.6-flash")) return jsonResponse({ error: "busy" }, 503);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "Gemini answered." }] } }] });
    }) as unknown as typeof fetch;

    const result = await askGemini(request, { apiKey: "g", model: "gemini-3.6-flash", fetchImpl });
    expect(result).toEqual({
      kind: "answer",
      text: "Gemini answered.",
      provider: "gemini",
      model: "gemini-3.8-flash",
    });
    expect(asked.filter((address) => address.endsWith("/models"))).toHaveLength(1);
  });

  it("reaches for the smaller Flash model when the larger one is rate limited", async () => {
    const tried: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      const address = String(url);
      tried.push(address);
      if (address.endsWith("/models")) {
        return jsonResponse({
          models: [
            { name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] },
            { name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
          ],
        });
      }
      if (address.includes("gemini-3.8-flash")) return jsonResponse({ error: "quota" }, 429);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: "The lite model answered." }] } }] });
    }) as unknown as typeof fetch;

    const result = await askGemini(request, { apiKey: "g", model: "gemini-3.8-flash", fetchImpl });
    expect(result).toEqual({
      kind: "answer",
      text: "The lite model answered.",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    });
    expect(tried.at(-1)).toContain("gemini-3.5-flash-lite");
  });

  it("asks Groq with the same instruction and the same records", async () => {
    let body = "";
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      body = String(init?.body ?? "");
      return jsonResponse({ choices: [{ message: { content: "An answer." } }] });
    }) as unknown as typeof fetch;
    await askGroq(request, { apiKey: "q", model: "openai/gpt-oss-120b", fetchImpl });
    expect(body).toContain("Never invent");
    expect(body).toContain("An unchecked test is neither a pass nor a failure");
    expect(body).toContain("no Markdown");
    expect(body).toContain("R01");
  });
});

describe("what the browser accepts back", () => {
  it("shows a written answer that the records support", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        kind: "answer",
        text: "4 of 18 tests passed. DEF-01 is the discount defect against R01.",
        provider: "groq",
        model: "openai/gpt-oss-120b",
      })) as unknown as typeof fetch;

    const result = await writeAnswer({
      question: "Summarise the report to me",
      records: RECORDS,
      consent: true,
      allowedIds: ["R01", "TC01", "DEF-01"],
      fetchImpl,
    });
    expect(result.kind).toBe("written");
    if (result.kind === "written") {
      expect(result.provider).toBe("groq");
      expect(result.model).toBe("openai/gpt-oss-120b");
    }
  });

  it("drops an answer with a figure the records do not contain", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ kind: "answer", text: "9 of 18 tests passed.", model: "m" })) as unknown as typeof fetch;
    const result = await writeAnswer({
      question: "Summarise the report to me",
      records: RECORDS,
      consent: true,
      allowedIds: ["R01", "TC01", "DEF-01"],
      fetchImpl,
    });
    expect(result).toEqual({ kind: "unavailable", reason: "The model used a figure that was not measured." });
  });

  it("drops an answer that names a test this project does not have", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ kind: "answer", text: "TC07 failed.", model: "m" })) as unknown as typeof fetch;
    const result = await writeAnswer({
      question: "What failed?",
      records: RECORDS,
      consent: true,
      allowedIds: ["R01", "TC01", "DEF-01"],
      fetchImpl,
    });
    expect(result).toEqual({
      kind: "unavailable",
      reason: "The model named something this project does not have.",
    });
  });

  it("passes a plain reason through and shows nothing raw", async () => {
    const plain = (async () =>
      jsonResponse({
        kind: "unavailable",
        reason: "Gemini is busy right now. Groq is busy right now.",
      })) as unknown as typeof fetch;
    expect(
      await writeAnswer({ question: "What failed?", records: RECORDS, allowedIds: [], consent: true, fetchImpl: plain }),
    ).toEqual({ kind: "unavailable", reason: "Gemini is busy right now. Groq is busy right now." });

    const raw = (async () =>
      jsonResponse({
        kind: "unavailable",
        reason: 'Gemini answered 503: {"error":{"code":503,"status":"UNAVAILABLE"}}',
      })) as unknown as typeof fetch;
    expect(
      await writeAnswer({ question: "What failed?", records: RECORDS, allowedIds: [], consent: true, fetchImpl: raw }),
    ).toEqual({ kind: "unavailable", reason: "The assistant service did not answer." });

    const html = (async () => new Response("<!doctype html><h1>502</h1>", { status: 502 })) as unknown as typeof fetch;
    expect(
      await writeAnswer({ question: "What failed?", records: RECORDS, allowedIds: [], consent: true, fetchImpl: html }),
    ).toEqual({ kind: "unavailable", reason: "The assistant service is unavailable." });
  });
});

describe("the guard on written answers", () => {
  it("allows the records' own figures and refuses the rest", () => {
    expect(numbersAreGrounded("4 of 18 tests passed", RECORDS)).toBe(true);
    expect(numbersAreGrounded("5 of 18 tests passed", RECORDS)).toBe(false);
    expect(citationsAreKnown("See TC01 and DEF-01", ["TC01", "DEF-01"])).toBe(true);
    expect(citationsAreKnown("See TC99", ["TC01"])).toBe(false);
  });

  it("refuses a verdict however it is worded", () => {
    const verdict = checkAnswer("The site is ready to ship.", { facts: RECORDS, allowedIds: [] });
    expect(verdict.ok).toBe(false);
    expect(checkAnswer("", { facts: RECORDS, allowedIds: [] }).ok).toBe(false);
  });
});
