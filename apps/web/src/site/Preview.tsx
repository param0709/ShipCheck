import { SampleLabel, Tabs } from "../ui/primitives.js";
import {
  SAMPLE_EXECUTION,
  SAMPLE_NOTICE,
  SAMPLE_REQUIREMENTS,
  SAMPLE_RESULTS,
} from "./sample-preview.js";

function Ring({ value }: { readonly value: string }): JSX.Element {
  return (
    <div className="flex items-center gap-4">
      <svg width="104" height="104" viewBox="0 0 104 104" role="img" aria-label={`PRD fulfilment ${value}`}>
        <circle cx="52" cy="52" r="42" fill="none" stroke="#E4E7EC" strokeWidth="14" />
        <circle
          cx="52"
          cy="52"
          r="42"
          fill="none"
          stroke="#0055FF"
          strokeWidth="14"
          strokeDasharray={`${String(0.7 * 2 * Math.PI * 42)} ${String(2 * Math.PI * 42)}`}
          transform="rotate(-90 52 52)"
        />
        <text x="52" y="58" textAnchor="middle" className="fill-ink text-xl font-bold">
          {value}
        </text>
      </svg>
      <p className="text-sm font-medium text-muted">PRD fulfilment</p>
    </div>
  );
}

function CountRow({
  icon,
  count,
  label,
  tone,
}: {
  readonly icon: string;
  readonly count: number;
  readonly label: string;
  readonly tone: string;
}): JSX.Element {
  return (
    <li className="flex items-center gap-3 py-1">
      <span aria-hidden="true" className={`grid h-6 w-6 place-items-center rounded ${tone}`}>
        {icon}
      </span>
      <span className="font-semibold">{count}</span>
      <span className="text-muted">{label}</span>
    </li>
  );
}

function ResultsPanel(): JSX.Element {
  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-xl font-bold">VoltCart validation report</h3>
        <span className="rounded-card border border-hairline px-3 py-2 text-sm text-muted">
          Download PDF · in the demo
        </span>
      </div>
      <div className="mt-6 grid gap-8 sm:grid-cols-2">
        <Ring value={SAMPLE_RESULTS.prdFulfilment} />
        <ul>
          <CountRow icon="✓" count={SAMPLE_RESULTS.satisfied} label="Satisfied" tone="bg-[#ECFDF3] text-[#027A48]" />
          <CountRow icon="✕" count={SAMPLE_RESULTS.failed} label="Failed" tone="bg-[#FEF3F2] text-[#B42318]" />
          <CountRow icon="–" count={SAMPLE_RESULTS.unchecked} label="Unchecked" tone="bg-[#FFFAEB] text-[#B54708]" />
        </ul>
      </div>
      <p className="mt-6 text-sm text-muted">
        {SAMPLE_RESULTS.passedTests} of {SAMPLE_RESULTS.totalTests} tests passed,{" "}
        {SAMPLE_RESULTS.failedTests} failed and {SAMPLE_RESULTS.uncheckedTests} stayed unchecked.
      </p>
    </div>
  );
}

function RequirementsPanel(): JSX.Element {
  return (
    <table className="w-full text-left text-sm">
      <caption className="sr-only">Sample extracted requirements</caption>
      <thead className="text-muted">
        <tr className="border-b border-hairline">
          <th scope="col" className="py-2 font-medium">ID</th>
          <th scope="col" className="py-2 font-medium">Requirement</th>
          <th scope="col" className="py-2 font-medium">Category</th>
          <th scope="col" className="py-2 font-medium">Status</th>
        </tr>
      </thead>
      <tbody>
        {SAMPLE_REQUIREMENTS.map((item) => (
          <tr key={item.id} className="border-b border-hairline last:border-0">
            <td className="py-3 font-mono text-xs">{item.id}</td>
            <td className="py-3 font-semibold">{item.text}</td>
            <td className="py-3 text-muted">{item.category}</td>
            <td className="py-3 text-[#027A48]">✓ {item.support}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ExecutionPanel(): JSX.Element {
  return (
    <ol className="space-y-3 text-sm">
      {SAMPLE_EXECUTION.map((entry) => (
        <li key={entry.at} className="flex gap-4">
          <span className="font-mono text-xs text-muted">{entry.at}</span>
          <span>{entry.text}</span>
        </li>
      ))}
    </ol>
  );
}

export function Preview(): JSX.Element {
  return (
    <div className="overflow-hidden rounded-xl border border-hairline shadow-[0_1px_2px_rgba(16,24,40,0.06)]">
      <div className="border-b border-hairline bg-[#F9FAFB] px-6 py-3">
        <SampleLabel>{SAMPLE_NOTICE}</SampleLabel>
      </div>
      <Tabs
        label="Sample product preview"
        initial="results"
        tabs={[
          { id: "requirements", label: "Requirements", panel: <RequirementsPanel /> },
          { id: "execution", label: "Execution", panel: <ExecutionPanel /> },
          { id: "results", label: "Results", panel: <ResultsPanel /> },
        ]}
      />
    </div>
  );
}
