/**
 * The guard on anything a language model writes.
 *
 * A model may put this project's records into better words. It may not add a
 * figure, name a requirement that does not exist, or turn a reading into
 * advice. Every answer is checked against the same records it was given, and
 * one failed check drops the whole answer; the verified retrieval answer is
 * shown instead. A written answer is therefore never the only source of a
 * fact on screen.
 */

const MAX_OUTPUT_CHARS = 4_000;

/** Every number in the answer must be one the records already state. */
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

export type GroundingVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/**
 * The whole check, in the order a reader would apply it: is there an answer,
 * is it an answer rather than an essay, does it name only what exists, are
 * its figures measured, and does it stop short of a verdict.
 */
export function checkAnswer(
  text: string,
  records: { readonly facts: string; readonly allowedIds: readonly string[] },
): GroundingVerdict {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, reason: "The model returned nothing." };
  if (trimmed.length > MAX_OUTPUT_CHARS) {
    return { ok: false, reason: "The model wrote more than an answer should be." };
  }
  if (!citationsAreKnown(trimmed, records.allowedIds)) {
    return { ok: false, reason: "The model named something this project does not have." };
  }
  if (!numbersAreGrounded(trimmed, records.facts)) {
    return { ok: false, reason: "The model used a figure that was not measured." };
  }
  if (/\b(ready to (ship|release)|go\/no-go|safe to (ship|release|launch))\b/iu.test(trimmed)) {
    return { ok: false, reason: "The model offered a verdict rather than a reading." };
  }
  return { ok: true };
}
