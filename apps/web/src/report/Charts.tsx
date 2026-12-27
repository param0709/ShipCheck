import { formatPercent } from "@shipcheck/core";

/**
 * Every chart here is drawn from measured counts and is paired with the same
 * figures in text, so nothing depends on colour or on seeing the picture.
 */

export function Ring({
  value,
  label,
}: {
  readonly value: number | null;
  readonly label: string;
}): JSX.Element {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const filled = value === null ? 0 : Math.max(0, Math.min(1, value)) * circumference;
  return (
    <svg
      viewBox="0 0 140 140"
      className="h-36 w-36 shrink-0"
      role="img"
      aria-label={`${label}: ${formatPercent(value)}`}
    >
      <circle cx="70" cy="70" r={radius} fill="none" stroke="#EAECF0" strokeWidth="16" />
      {value === null || filled === 0 ? null : (
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke="#1A56DB"
          strokeWidth="16"
          strokeLinecap="round"
          strokeDasharray={`${String(filled)} ${String(circumference - filled)}`}
          transform="rotate(-90 70 70)"
        />
      )}
      <text
        x="70"
        y="78"
        textAnchor="middle"
        className="fill-ink text-[26px] font-bold"
        style={{ fontSize: 26 }}
      >
        {formatPercent(value)}
      </text>
    </svg>
  );
}

export interface Slice {
  readonly label: string;
  readonly value: number;
  readonly colour: string;
}

export function Donut({
  slices,
  total,
  caption,
}: {
  readonly slices: readonly Slice[];
  readonly total: number;
  readonly caption: string;
}): JSX.Element {
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const described = slices
    .map((slice) => `${String(slice.value)} ${slice.label}`)
    .join(", ");
  return (
    <svg
      viewBox="0 0 140 140"
      className="h-36 w-36 shrink-0"
      role="img"
      aria-label={`${caption}: ${described} of ${String(total)}`}
    >
      <circle cx="70" cy="70" r={radius} fill="none" stroke="#EAECF0" strokeWidth="16" />
      {slices.map((slice) => {
        if (total === 0 || slice.value === 0) return null;
        const length = (slice.value / total) * circumference;
        const dash = `${String(length)} ${String(circumference - length)}`;
        const element = (
          <circle
            key={slice.label}
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke={slice.colour}
            strokeWidth="16"
            strokeDasharray={dash}
            strokeDashoffset={-offset}
            transform="rotate(-90 70 70)"
          />
        );
        offset += length;
        return element;
      })}
      <text x="70" y="68" textAnchor="middle" className="fill-ink font-bold" style={{ fontSize: 26 }}>
        {total}
      </text>
      <text x="70" y="88" textAnchor="middle" className="fill-muted" style={{ fontSize: 12 }}>
        Tests
      </text>
    </svg>
  );
}

export function Bar({
  label,
  value,
  total,
  colour,
}: {
  readonly label: string;
  readonly value: number;
  readonly total: number;
  readonly colour: string;
}): JSX.Element {
  const width = total === 0 ? 0 : Math.round((value / total) * 100);
  return (
    <li className="flex items-center gap-4 py-1.5 text-sm">
      <span className="w-32 shrink-0">{label}</span>
      <span className="h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[#EAECF0]">
        <span
          className="block h-full rounded-full"
          style={{ width: `${String(width)}%`, background: colour }}
        />
      </span>
      <span className="w-8 shrink-0 text-right font-semibold">{value}</span>
    </li>
  );
}
