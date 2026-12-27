import { useEffect, useRef, useState } from "react";
import { answerQuestion, modeLabel, type AssistantAnswer, type Citation } from "@shipcheck/core";
import { generateGrounded, probeLocalModel, type LocalModelStatus } from "@shipcheck/intelligence";

import { useSession } from "../workspace/session.js";

interface Turn {
  readonly id: number;
  readonly question: string;
  readonly answer: AssistantAnswer;
  readonly source: "records" | "local model";
  readonly note: string | null;
}

/** Everything the optional model is allowed to see, and nothing else. */
function factsFor(answer: AssistantAnswer, extra: string): string {
  return [answer.text, extra].filter((part) => part !== "").join("\n");
}

export function AssistantDrawer(): JSX.Element | null {
  const session = useSession();
  const [turns, setTurns] = useState<readonly Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<LocalModelStatus | null>(null);
  const [endpointDraft, setEndpointDraft] = useState("http://127.0.0.1:8080");
  const [showOptional, setShowOptional] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);

  const open = session.assistantOpen;

  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    field.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") session.toggleAssistant(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open, session]);

  if (!open) return null;

  const mode = session.localEndpoint !== null && status?.available === true ? "local_model" : "lexical";

  const ask = (asked: string): void => {
    const trimmed = asked.trim();
    if (trimmed === "") return;
    setBusy(true);
    const grounded = answerQuestion(trimmed, {
      projectName: session.projectName,
      requirements: session.requirements,
      cases: session.cases,
      report: session.report,
    });
    const id = turns.length + 1;
    const add = (turn: Turn): void => {
      setTurns((current) => [...current, turn]);
      setBusy(false);
      setQuestion("");
    };

    if (session.localEndpoint === null || status?.available !== true || grounded.refusal !== null) {
      add({ id, question: trimmed, answer: grounded, source: "records", note: null });
      return;
    }

    const allowedIds = [
      ...session.requirements.map((item) => item.id),
      ...session.cases.map((item) => item.id),
      ...(session.report?.defects.map((item) => item.id) ?? []),
    ];
    void generateGrounded({
      endpoint: session.localEndpoint,
      question: trimmed,
      facts: factsFor(grounded, session.report?.summary ?? ""),
      allowedIds,
    }).then((result) => {
      if (result.kind === "generated") {
        add({
          id,
          question: trimmed,
          answer: { ...grounded, text: result.text },
          source: "local model",
          note: "Written by the local model and checked against the records behind it.",
        });
      } else {
        add({
          id,
          question: trimmed,
          answer: grounded,
          source: "records",
          note: `${result.reason} Answered from the records instead.`,
        });
      }
    });
  };

  const follow = (citation: Citation): void => {
    if (citation.kind === "document") return;
    // One drawer at a time: this one steps aside for the evidence panel.
    session.toggleAssistant(false);
    session.setFocus({ kind: citation.kind, id: citation.id });
    if (session.report !== null) session.goTo(7);
  };

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="AI Assistant"
      aria-modal="false"
      className="fixed bottom-0 right-0 top-[73px] z-20 flex w-full flex-col overflow-y-auto border-l border-hairline bg-white p-6 shadow-xl md:w-1/3"
    >
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <span aria-hidden="true" className="text-action">
            ✦
          </span>
          AI Assistant
        </h2>
        <button
          type="button"
          onClick={() => {
            session.toggleAssistant(false);
          }}
          aria-label="Close the assistant"
          className="text-muted"
        >
          ✕
        </button>
      </div>

      <p className="mt-2">
        <span className="rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-semibold text-action">
          {modeLabel(mode)}
        </span>
      </p>
      <p className="mt-2 text-xs text-muted">
        {mode === "local_model"
          ? "A model on your own machine writes the wording. Every figure and link it uses is checked against the records first."
          : "Answers are composed from this project's document, plan and results. Nothing is sent anywhere."}
      </p>

      <div className="mt-4 min-w-0 flex-1 space-y-5">
        {turns.length === 0 ? (
          <div className="text-sm text-muted">
            <p>Ask about a requirement, a test, a defect or the results. For example:</p>
            <ul className="mt-2 space-y-2">
              {["What failed?", "Why did TC01 fail?", "What could not be checked?"].map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    onClick={() => {
                      ask(example);
                    }}
                    className="rounded-card border border-hairline px-3 py-1.5 text-left text-sm text-ink"
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {turns.map((turn) => (
          <div key={turn.id}>
            <p className="ml-auto w-fit max-w-[85%] break-words rounded-card bg-[#EEF4FF] px-3 py-2 text-sm">
              {turn.question}
            </p>
            <p className="mt-3 break-words text-sm leading-6">{turn.answer.text}</p>
            {turn.answer.citations.length === 0 ? null : (
              <ul className="mt-2 flex flex-wrap gap-2">
                {turn.answer.citations.map((citation) => (
                  <li key={`${citation.kind}-${citation.id}`}>
                    <button
                      type="button"
                      onClick={() => {
                        follow(citation);
                      }}
                      className="rounded-card border border-hairline px-2 py-1 text-xs text-action"
                    >
                      <span aria-hidden="true">🔗 </span>
                      {citation.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {turn.note === null ? null : <p className="mt-2 text-xs text-muted">{turn.note}</p>}
            <p className="mt-1 text-xs text-muted">Source: {turn.source}.</p>
          </div>
        ))}
      </div>

      <form
        className="mt-5 flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          ask(question);
        }}
      >
        <input
          ref={field}
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value);
          }}
          placeholder="Ask about this project"
          aria-label="Ask about this project"
          className="min-w-0 flex-1 rounded-card border border-hairline px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={busy || question.trim() === ""}
          className="rounded-card bg-action px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          {busy ? "…" : "Send"}
        </button>
      </form>

      <div className="mt-4 border-t border-hairline pt-3 text-xs">
        <button
          type="button"
          onClick={() => {
            setShowOptional((current) => !current);
          }}
          aria-expanded={showOptional}
          className="text-muted underline"
        >
          Optional local model
        </button>
        {showOptional ? (
          <div className="mt-2 space-y-2">
            <p className="text-muted">
              If you are running llama.cpp on this machine, ShipCheck can use it for wording only.
              Nothing is downloaded for you and no project text leaves your machine.
            </p>
            <div className="flex items-center gap-2">
              <input
                value={endpointDraft}
                onChange={(event) => {
                  setEndpointDraft(event.target.value);
                }}
                aria-label="Local model address"
                className="min-w-0 flex-1 rounded-card border border-hairline px-2 py-1"
              />
              <button
                type="button"
                onClick={() => {
                  void probeLocalModel({ endpoint: endpointDraft, timeoutMs: 2500 }).then((result) => {
                    setStatus(result);
                    session.setLocalEndpoint(result.available ? endpointDraft : null);
                  });
                }}
                className="rounded-card border border-hairline px-2 py-1 font-semibold"
              >
                Check
              </button>
            </div>
            {status === null ? null : (
              <p role="status" className={status.available ? "text-[#027A48]" : "text-muted"}>
                {status.detail}
                {status.model === undefined ? "" : ` Model: ${status.model}.`}
              </p>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
