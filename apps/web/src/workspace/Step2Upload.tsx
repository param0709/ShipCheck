import { useRef, useState } from "react";
import { LIMITS, parsePdf } from "../prd/parse-pdf.js";
import { useSession } from "./session.js";
import { assessCapability } from "./capability.js";
import { dataStatement } from "../site/data-handling.js";
import { useRuntime } from "../local/runtime.js";

const STAGES = [
  "Reading the file",
  "Extracting text",
  "Identifying rules",
  "Checking what is supported",
  "Preparing the review",
] as const;

export function Step2Upload(): JSX.Element {
  const session = useSession();
  const runtime = useRuntime();
  // What happens to this document depends on where the run will happen, so the
  // statement is read from the same assessment the first screen used.
  const statement = dataStatement(
    assessCapability({ runtime, mode: session.mode, url: session.url }).place,
  );
  const input = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState(false);

  async function handle(file: File): Promise<void> {
    session.setError(null);
    setStage(0);
    let result: Awaited<ReturnType<typeof parsePdf>>;
    try {
      result = await parsePdf(file);
    } catch {
      // The reader is loaded on demand, so it is missing if ShipCheck was stopped or rebuilt.
      setStage(null);
      session.setError("The PDF reader could not load. Check that ShipCheck is still running, reload this page and try again.");
      return;
    }
    if (!result.ok) {
      setStage(null);
      session.setError(result.error.remedy);
      return;
    }
    for (let index = 1; index < STAGES.length; index += 1) setStage(index);
    session.acceptDocument(
      { name: file.name, pageCount: result.value.pageCount, bytes: result.value.bytes },
      result.value.pages,
    );
    setStage(null);
  }

  async function useSample(): Promise<void> {
    const response = await fetch("/samples/VoltCart_Sample_PRD.pdf");
    const blob = await response.blob();
    // The same parser reads the sample and an upload. No shortcut for samples.
    await handle(new File([blob], "VoltCart_Sample_PRD.pdf", { type: "application/pdf" }));
  }

  return (
    <div className="max-w-2xl">
      <h1 className="text-3xl font-bold tracking-tight">Upload the requirements</h1>
      <p className="mt-3 text-muted">
        One English PDF with selectable text, up to {LIMITS.maxPages} pages and 5 MB. You can paste
        the requirements instead.
      </p>
      <details className="mt-3 rounded-card border border-hairline p-4 text-sm">
        <summary className="cursor-pointer font-semibold">{statement.summary}</summary>
        <dl className="mt-3 space-y-2 text-muted">
          <div>
            <dt className="font-medium text-ink">What leaves this browser</dt>
            <dd>
              <ul className="list-disc pl-5">
                {statement.leavesBrowser.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt className="font-medium text-ink">Who can read it</dt>
            <dd>{statement.whoCanRead}</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">How long it is kept</dt>
            <dd>{statement.retention}</dd>
          </div>
          <div>
            <dt className="font-medium text-ink">Getting rid of it</dt>
            <dd>{statement.deletion}</dd>
          </div>
        </dl>
      </details>

      {session.file === null ? (
        <>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => {
              setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              const file = event.dataTransfer.files[0];
              if (file !== undefined) void handle(file);
            }}
            className={`mt-8 rounded-card border-2 border-dashed p-10 text-center ${
              dragging ? "border-action bg-[#F5F8FF]" : "border-hairline"
            }`}
          >
            <p className="text-sm text-muted">Drag a PDF here</p>
            <input
              ref={input}
              id="prd-file"
              type="file"
              accept="application/pdf"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) void handle(file);
              }}
            />
            <button
              type="button"
              onClick={() => {
                input.current?.click();
              }}
              className="mt-4 rounded-card border border-hairline px-4 py-2 text-sm font-semibold"
            >
              Browse files
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-4 text-sm">
            <button type="button" onClick={() => void useSample()} className="text-action underline">
              Use sample PRD
            </button>
            <a href="/samples/PRD_Blank_Template.pdf" download className="text-action underline">
              Download a blank template
            </a>
          </div>
        </>
      ) : (
        <div className="mt-8 rounded-card border border-hairline p-4">
          <p className="font-semibold">{session.file.name}</p>
          <p className="mt-1 text-sm text-muted">
            {session.file.pageCount} {session.file.pageCount === 1 ? "page" : "pages"} ·{" "}
            {(session.file.bytes / 1024).toFixed(0)} kB ·{" "}
            {session.extraction?.requirements.length ?? 0} requirements found
          </p>
          <div className="mt-3 flex flex-wrap gap-4 text-sm">
            <button
              type="button"
              onClick={() => {
                setPreview(true);
              }}
              className="text-action underline"
            >
              Preview the text
            </button>
            <button
              type="button"
              onClick={() => {
                input.current?.click();
              }}
              className="text-action underline"
            >
              Replace
            </button>
            <button
              type="button"
              onClick={() => {
                session.clearDocument();
              }}
              className="text-action underline"
            >
              Remove
            </button>
          </div>
          <input
            ref={input}
            type="file"
            accept="application/pdf"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file !== undefined) void handle(file);
            }}
          />
        </div>
      )}

      {stage === null ? null : (
        <ol className="mt-6 space-y-1 text-sm" aria-live="polite">
          {STAGES.map((label, index) => (
            <li key={label} className={index <= stage ? "text-ink" : "text-muted"}>
              {index < stage ? "✓" : index === stage ? "…" : "○"} {label}
            </li>
          ))}
        </ol>
      )}

      {preview ? (
        <div
          role="dialog"
          aria-label="Extracted text"
          className="mt-6 max-h-80 overflow-y-auto rounded-card border border-hairline bg-[#F9FAFB] p-4"
        >
          {session.pages.map((page) => (
            <div key={page.page} className="mb-4">
              <p className="font-mono text-xs text-muted">Page {page.page}</p>
              <pre className="whitespace-pre-wrap text-xs">{page.text}</pre>
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              setPreview(false);
            }}
            className="text-sm text-action underline"
          >
            Close preview
          </button>
        </div>
      ) : null}

      <div className="mt-8 flex gap-3">
        <button
          type="button"
          onClick={() => {
            session.goTo(1);
          }}
          className="rounded-card border border-hairline px-5 py-3 text-sm font-semibold"
        >
          Back
        </button>
        <button
          type="button"
          disabled={session.file === null}
          onClick={() => {
            session.goTo(3);
          }}
          className="rounded-card bg-action px-5 py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          Review requirements <span aria-hidden="true">→</span>
        </button>
      </div>
    </div>
  );
}
