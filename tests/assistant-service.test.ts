import { describe, expect, it } from "vitest";

import { askGemini, buildPrompt, discoverModel, parseRequest, readAnswer } from "../api/assistant.js";
import { checkAnswer, citationsAreKnown, numbersAreGrounded } from "@shipcheck/intelligence";
import { writeAnswer } from "../apps/web/src/assistant/gemini.js";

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

    expect(result).toEqual({ kind: "answer", text: "4 of 18 tests passed.", model: "gemini-3.8-flash" });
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

    expect(result).toEqual({ kind: "answer", text: "An answer.", model: "gemini-3.8-flash" });
    expect(asked.some((address) => address.endsWith("/models"))).toBe(true);
  });

  it("says what went wrong instead of throwing", async () => {
    const failing = (async () => jsonResponse({ error: "quota" }, 429)) as unknown as typeof fetch;
    const result = await askGemini(
      { question: "What failed?", records: RECORDS },
      { apiKey: "k", model: "gemini-3.8-flash", fetchImpl: failing },
    );
    expect(result.kind).toBe("unavailable");
    if (result.kind === "unavailable") expect(result.reason).toContain("429");

    const broken = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    const offline = await askGemini(
      { question: "What failed?", records: RECORDS },
      { apiKey: "k", model: "gemini-3.8-flash", fetchImpl: broken },
    );
    expect(offline.kind).toBe("unavailable");
  });

  it("reads nothing out of an empty reply, and lists no model when the key is refused", async () => {
    expect(readAnswer({ candidates: [] })).toBeNull();
    expect(readAnswer({ candidates: [{ content: { parts: [{ text: "  " }] } }] })).toBeNull();
    const refused = (async () => jsonResponse({ error: "bad key" }, 403)) as unknown as typeof fetch;
    expect(await discoverModel("k", refused)).toBeNull();
  });
});

describe("what the browser accepts back", () => {
  it("shows a written answer that the records support", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        kind: "answer",
        text: "4 of 18 tests passed. DEF-01 is the discount defect against R01.",
        model: "gemini-3.8-flash",
      })) as unknown as typeof fetch;

    const result = await writeAnswer({
      question: "Summarise the report to me",
      records: RECORDS,
      allowedIds: ["R01", "TC01", "DEF-01"],
      fetchImpl,
    });
    expect(result.kind).toBe("written");
  });

  it("drops an answer with a figure the records do not contain", async () => {
    const fetchImpl = (async () =>
      jsonResponse({ kind: "answer", text: "9 of 18 tests passed.", model: "m" })) as unknown as typeof fetch;
    const result = await writeAnswer({
      question: "Summarise the report to me",
      records: RECORDS,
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
      allowedIds: ["R01", "TC01", "DEF-01"],
      fetchImpl,
    });
    expect(result).toEqual({
      kind: "unavailable",
      reason: "The model named something this project does not have.",
    });
  });

  it("passes the service's own reason through when there is no key", async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        kind: "unavailable",
        reason: "No GEMINI_API_KEY is configured on this deployment, so the written answer is unavailable.",
      })) as unknown as typeof fetch;
    const result = await writeAnswer({
      question: "What failed?",
      records: RECORDS,
      allowedIds: [],
      fetchImpl,
    });
    expect(result).toEqual({
      kind: "unavailable",
      reason: "No GEMINI_API_KEY is configured on this deployment, so the written answer is unavailable.",
    });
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
