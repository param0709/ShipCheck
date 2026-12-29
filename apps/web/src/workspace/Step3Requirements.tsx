import { useState } from "react";
import type { DocumentDomain, Requirement } from "@shipcheck/core";
import { blockingRequirements, excludedRequirements, useSession } from "./session.js";

const CATEGORY_LABELS: Record<Requirement["category"], string> = {
  functional: "Functional",
  responsive: "Responsive",
  business_rules: "Business rule",
  regression: "Regression",
  form_validation: "Form validation",
  end_to_end: "End to end",
};

function SupportBadge({ requirement }: { readonly requirement: Requirement }): JSX.Element {
  if (requirement.support === "supported") {
    return (
      <span className="rounded-full bg-[#ECFDF3] px-3 py-1 text-xs font-semibold text-[#027A48]">
        ✓ Supported
      </span>
    );
  }
  if (requirement.support === "unsupported") {
    return (
      <span className="rounded-full bg-[#FEF3F2] px-3 py-1 text-xs font-semibold text-[#B42318]">
        ✕ Not supported
      </span>
    );
  }
  return (
    <span className="rounded-full bg-[#FFFAEB] px-3 py-1 text-xs font-semibold text-[#B54708]">
      − Needs a closer look
    </span>
  );
}

function Editor({
  requirement,
  onClose,
}: {
  readonly requirement: Requirement;
  readonly onClose: () => void;
}): JSX.Element {
  const session = useSession();
  const others = session.requirements.filter((item) => item.id !== requirement.id);
  const [mergeWith, setMergeWith] = useState("");

  return (
    <aside className="rounded-card border border-hairline p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Edit {requirement.id}</h2>
        <button type="button" onClick={onClose} aria-label="Close the editor" className="text-muted">
          ✕
        </button>
      </div>

      <label htmlFor="edit-text" className="mt-4 block text-sm font-medium">
        Requirement
      </label>
      <input
        id="edit-text"
        value={requirement.text}
        onChange={(event) => {
          session.updateRequirement(requirement.id, { text: event.target.value });
        }}
        className="mt-1 w-full rounded-card border border-hairline px-3 py-2 text-sm"
      />

      <label htmlFor="edit-expected" className="mt-4 block text-sm font-medium">
        Expected behaviour
      </label>
      <textarea
        id="edit-expected"
        rows={4}
        value={requirement.expected}
        onChange={(event) => {
          session.updateRequirement(requirement.id, { expected: event.target.value });
        }}
        className="mt-1 w-full rounded-card border border-hairline px-3 py-2 text-sm"
      />

      <label htmlFor="edit-category" className="mt-4 block text-sm font-medium">
        Category
      </label>
      <select
        id="edit-category"
        value={requirement.category}
        onChange={(event) => {
          session.updateRequirement(requirement.id, {
            category: event.target.value as Requirement["category"],
          });
        }}
        className="mt-1 w-full rounded-card border border-hairline px-3 py-2 text-sm"
      >
        {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>

      <div className="mt-4 flex items-start gap-3">
        <input
          id="edit-selected"
          type="checkbox"
          checked={requirement.selected}
          onChange={(event) => {
            session.updateRequirement(requirement.id, { selected: event.target.checked });
          }}
          className="mt-1 h-4 w-4"
        />
        <label htmlFor="edit-selected" className="text-sm">
          Include in the approved scope. Leaving it out is recorded as an exclusion, not as a pass.
        </label>
      </div>

      {others.length === 0 ? null : (
        <div className="mt-5 border-t border-hairline pt-4">
          <label htmlFor="edit-merge" className="block text-sm font-medium">
            Merge another requirement into this one
          </label>
          <div className="mt-1 flex gap-2">
            <select
              id="edit-merge"
              value={mergeWith}
              onChange={(event) => {
                setMergeWith(event.target.value);
              }}
              className="w-full rounded-card border border-hairline px-3 py-2 text-sm"
            >
              <option value="">Choose one</option>
              {others.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.id} · {item.text.slice(0, 40)}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={mergeWith === ""}
              onClick={() => {
                session.mergeRequirements(requirement.id, mergeWith);
                setMergeWith("");
              }}
              className="rounded-card border border-hairline px-3 py-2 text-sm font-semibold disabled:opacity-40"
            >
              Merge
            </button>
          </div>
          <p className="mt-2 text-xs text-muted">
            Both source references are kept, so the original PRD score stays honest.
          </p>
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          session.deleteRequirement(requirement.id);
          onClose();
        }}
        className="mt-5 text-sm text-[#B42318] underline"
      >
        Delete {requirement.id}
      </button>
    </aside>
  );
}

function Row({
  requirement,
  expanded,
  onToggle,
  onEdit,
}: {
  readonly requirement: Requirement;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onEdit: () => void;
}): JSX.Element {
  return (
    <>
      <tr className="border-b border-hairline">
        <td className="py-3">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            aria-label={`Details for ${requirement.id}`}
            className="px-1 text-muted"
          >
            {expanded ? "⌄" : "›"}
          </button>
        </td>
        <td className="py-3 font-mono text-xs">{requirement.id}</td>
        <td className="py-3 font-semibold">{requirement.text}</td>
        <td className="py-3 text-muted">{CATEGORY_LABELS[requirement.category]}</td>
        <td className="py-3">
          <SupportBadge requirement={requirement} />
        </td>
        <td className="py-3 text-right">
          <button type="button" onClick={onEdit} className="text-action underline">
            Edit
          </button>
        </td>
      </tr>
      {expanded ? (
        <tr className="border-b border-hairline bg-[#F9FAFB]">
          <td />
          <td colSpan={5} className="py-4 pr-4">
            <dl className="space-y-2 text-sm">
              <div className="flex gap-3">
                <dt className="w-32 shrink-0 text-muted">Feature</dt>
                <dd>{requirement.feature}</dd>
              </div>
              {requirement.precondition === "" ? null : (
                <div className="flex gap-3">
                  <dt className="w-32 shrink-0 text-muted">Precondition</dt>
                  <dd>{requirement.precondition}</dd>
                </div>
              )}
              <div className="flex gap-3">
                <dt className="w-32 shrink-0 text-muted">Expected</dt>
                <dd>{requirement.expected}</dd>
              </div>
              {requirement.constraints.length === 0 ? null : (
                <div className="flex gap-3">
                  <dt className="w-32 shrink-0 text-muted">Constraints</dt>
                  <dd>{requirement.constraints.join(" · ")}</dd>
                </div>
              )}
              <div className="flex gap-3">
                <dt className="w-32 shrink-0 text-muted">Source</dt>
                <dd>
                  {requirement.sourceSpans.length === 0
                    ? "Added by hand"
                    : requirement.sourceSpans
                        .map((span) => `${span.sourceId}, page ${String(span.page)}`)
                        .join(" · ")}
                </dd>
              </div>
              {requirement.assumptions.length === 0 ? null : (
                <div className="flex gap-3">
                  <dt className="w-32 shrink-0 text-muted">Assumptions</dt>
                  <dd>
                    <ul className="list-disc pl-4">
                      {requirement.assumptions.map((assumption) => (
                        <li key={assumption}>{assumption}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
              {requirement.supportReason === "" ? null : (
                <div className="flex gap-3">
                  <dt className="w-32 shrink-0 text-muted">Why</dt>
                  <dd>{requirement.supportReason}</dd>
                </div>
              )}
            </dl>
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * What the document looks like, in the reviewer's words. It labels this screen
 * and nothing else: every capability is available whatever the label says.
 */
const DOMAIN_LABEL: Readonly<Record<DocumentDomain, string>> = {
  ecommerce: "Online shop",
  jobs: "Jobs and recruitment",
  support: "Help and support",
  content: "Content and catalogue",
  booking: "Booking and travel",
  general: "General website",
};

export function Step3Requirements(): JSX.Element {
  const session = useSession();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const blocked = blockingRequirements(session.requirements);
  const excluded = excludedRequirements(session.requirements);
  const editingRequirement = session.requirements.find((item) => item.id === editing) ?? null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            Review requirements{" "}
            <span className="text-xl font-normal text-muted">
              {session.requirements.length} extracted
            </span>
          </h1>
          <p className="mt-2 text-sm text-muted">
            Every row keeps the page it came from. Edit anything that was read wrongly.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-card border border-hairline px-3 py-2 text-sm">
            {DOMAIN_LABEL[session.domain]}
          </span>
          <button
            type="button"
            onClick={() => {
              session.addRequirement();
            }}
            className="rounded-card border border-hairline px-3 py-2 text-sm font-semibold"
          >
            + Add requirement
          </button>
        </div>
      </div>

      {blocked.length > 0 ? (
        <p role="alert" className="mt-6 rounded-card border border-[#FDA29B] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]">
          {blocked.map((item) => item.id).join(", ")} asks for something ShipCheck cannot do:{" "}
          {blocked[0]?.supportReason} Take it out of scope, or edit the wording to say what should be
          visible when it works. Nothing is approved until then.
        </p>
      ) : null}

      {excluded.length > 0 ? (
        <div className="mt-4 rounded-card border border-hairline bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]">
          <p>
            {excluded.length === 1 ? "1 requirement is" : `${String(excluded.length)} requirements are`}{" "}
            out of scope for this run and will not be checked. They stay in the report and count
            against the document&apos;s fulfilment, so nothing is quietly dropped.
          </p>
          <ul className="mt-2 list-disc pl-5">
            {excluded.map((item) => (
              <li key={item.id}>
                <span className="font-semibold">{item.id}</span> {item.text}
                {item.supportReason === "" ? "" : ` — ${item.supportReason}`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {session.extraction?.notes.map((note) => (
        <p key={note} role="status" className="mt-4 rounded-card bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]">
          {note}
        </p>
      ))}

      {(session.extraction?.overflow.length ?? 0) > 0 ? (
        <ul className="mt-3 list-disc pl-6 text-sm text-muted">
          {session.extraction?.overflow.map((item) => (
            <li key={item.sourceId}>
              {item.sourceId} · {item.text} — not read
            </li>
          ))}
        </ul>
      ) : null}

      <div className={`mt-6 grid gap-6 ${editingRequirement === null ? "" : "lg:grid-cols-[2fr_1fr]"}`}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <caption className="sr-only">Requirements extracted from the document</caption>
            <thead className="border-b border-hairline text-muted">
              <tr>
                <th scope="col" className="w-8" />
                <th scope="col" className="py-2 font-medium">ID</th>
                <th scope="col" className="py-2 font-medium">Requirement</th>
                <th scope="col" className="py-2 font-medium">Category</th>
                <th scope="col" className="py-2 font-medium">Status</th>
                <th scope="col" className="py-2 text-right font-medium">Edit</th>
              </tr>
            </thead>
            <tbody>
              {session.requirements.map((requirement) => (
                <Row
                  key={requirement.id}
                  requirement={requirement}
                  expanded={expanded === requirement.id}
                  onToggle={() => {
                    setExpanded(expanded === requirement.id ? null : requirement.id);
                  }}
                  onEdit={() => {
                    setEditing(requirement.id);
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>

        {editingRequirement === null ? null : (
          <Editor
            requirement={editingRequirement}
            onClose={() => {
              setEditing(null);
            }}
          />
        )}
      </div>

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={() => {
            session.goTo(2);
          }}
          className="rounded-card border border-hairline px-5 py-3 text-sm font-semibold"
        >
          Back
        </button>
        <button
          type="button"
          disabled={blocked.length > 0 || session.requirements.length === 0}
          onClick={() => {
            session.goTo(4);
          }}
          className="rounded-card bg-action px-5 py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          Continue to testing preferences <span aria-hidden="true">→</span>
        </button>
      </div>
    </div>
  );
}
