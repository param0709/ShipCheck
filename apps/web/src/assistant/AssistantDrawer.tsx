import { useEffect, useRef, useState } from "react";
import { answerQuestion, type AssistantAnswer, type Citation } from "@shipcheck/core";

import { useSession } from "../workspace/session.js";
import { useRuntime } from "../local/runtime.js";
import { recordsFor } from "./records.js";
import { providerName, writeAnswer } from "./writer.js";

interface Turn {
  readonly id: number;
  readonly question: string;
  readonly answer: AssistantAnswer;
  readonly source: string;
  readonly note: string | null;
}

const EXAMPLES = [
  "Summarise the report to me",
  "What failed?",
  "Why did TC01 fail?",
  "What could not be checked?",
] as const;

export function AssistantDrawer(): JSX.Element | null {
  const session = useSession();
  const runtime = useRuntime();
  const [turns, setTurns] = useState<readonly Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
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

  const context = {
    projectName: session.projectName,
    requirements: session.requirements,
    cases: session.cases,
    report: session.report,
  };

  const ask = (asked: string): void => {
    const trimmed = asked.trim();
    if (trimmed === "") return;
    setBusy(true);
    const grounded = answerQuestion(trimmed, context);
    const id = turns.length + 1;
    const add = (turn: Turn): void => {
      setTurns((current) => [...current, turn]);
      setBusy(false);
      setQuestion("");
    };

    // Without consent, or where the records already refuse the question,
    // nothing leaves this browser.
    if (!session.aiConsent || grounded.refusal !== null) {
      add({ id, question: trimmed, answer: grounded, source: "records", note: null });
      return;
    }

    const records = recordsFor(context);
    const allowedIds = [
      ...session.requirements.map((item) => item.id),
      ...session.cases.map((item) => item.id),
      ...(session.report?.defects.map((item) => item.id) ?? []),
    ];

    // Consent is checked above and travels with the request, because the
    // hosted service refuses a model call that does not carry it.
    void writeAnswer({ question: trimmed, records, allowedIds, consent: session.aiConsent, ...(runtime === "cloud" ? { endpoint: "/api/cloud/assistant" } : {}) }).then((result) => {
      if (result.kind === "written") {
        const written = providerName(result.provider);
        add({
          id,
          question: trimmed,
          answer: { ...grounded, text: result.text },
          source: result.model === "" ? written : `${written} (${result.model})`,
          note: `Written by ${written} from this project's records, and every figure and identifier in it checked against them.`,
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

      <p className="mt-2 text-xs text-muted">
        {session.aiConsent
          ? "Answers are written by Google Gemini, or by Groq when Gemini is busy, from this project's requirements, plan and results. Every figure in them is checked against those records first. The same approval lets ShipCheck ask a model which capability an unreadable requirement calls for, sending only that requirement's wording and the page's control names and headings."
          : "Answers are composed from this project's document, plan and results. Nothing is sent anywhere."}
      </p>

      {session.aiConsent ? null : (
        <div className="mt-3 rounded-card border border-hairline p-3 text-xs">
          <p className="font-semibold">Let a language model write the answers?</p>
          <p className="mt-1 text-muted">
            This sends the requirements, the test plan and the results of this project, through
            ShipCheck&apos;s own server, to Google&apos;s Gemini API, and to Groq&apos;s API when Gemini is
            busy, for this session only. The same approval also lets ShipCheck ask a model which
            capability a requirement calls for when it cannot read one itself: that request carries
            one requirement&apos;s wording and, from the page, the names of its buttons and links and
            its headings, and nothing else. Your PRD file, your credentials, the values in any field
            and the rest of your site&apos;s pages are never sent. Nothing is stored by ShipCheck,
            and you can carry on without it: the assistant answers from the records, and testing
            runs exactly as it does offline.
          </p>
          <button
            type="button"
            onClick={() => {
              session.setAiConsent(true);
            }}
            className="mt-2 rounded-card bg-action px-3 py-1.5 font-semibold text-white"
          >
            Allow Gemini or Groq for this session
          </button>
        </div>
      )}

      <div className="mt-4 min-w-0 flex-1 space-y-5">
        {turns.length === 0 ? (
          <div className="text-sm text-muted">
            <p>Ask about a requirement, a test, a defect or the results. For example:</p>
            <ul className="mt-2 space-y-2">
              {EXAMPLES.map((example) => (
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
            <p className="mt-3 whitespace-pre-line break-words text-sm leading-6">{turn.answer.text}</p>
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
    </div>
  );
}
