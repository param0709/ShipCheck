/**
 * The one way the agent reaches a language model. The core holds no key and
 * makes no network call of its own: an implementation is handed in, and it is
 * the implementation that enforces consent, the run's budget and provider
 * quotas.
 */
export type AgentRole = "understand" | "plan" | "judge";

export interface AgentAsk {
  readonly role: AgentRole;
  readonly instruction: string;
  readonly prompt: string;
  readonly maxOutputTokens: number;
  /** When this request is no longer worth waiting for, in the runner's clock. */
  readonly deadline?: number;
}

export type AgentReply =
  | { readonly kind: "text"; readonly text: string; readonly model: string }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface AgentModel {
  ask(request: AgentAsk): Promise<AgentReply>;
}

/** Reads a model's answer as one JSON object, or null. Nothing else is accepted. */
export function readJsonReply(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}
