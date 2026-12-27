export function Logo({ size = 28 }: { readonly size?: number }): JSX.Element {
  return (
    <span className="inline-flex items-center gap-2">
      <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        role="img"
        aria-label="ShipCheck"
        fill="none"
      >
        <path
          d="M24 6H14.5C11.46 6 9 8.24 9 11c0 2.76 2.46 5 5.5 5h3c3.04 0 5.5 2.24 5.5 5s-2.46 5-5.5 5H8"
          stroke="#0055FF"
          strokeWidth="4"
          strokeLinecap="square"
        />
        <path d="M11 17.5 15 22l7-8" stroke="#0055FF" strokeWidth="3.2" strokeLinecap="square" />
      </svg>
      <span className="text-xl font-bold tracking-tight">ShipCheck</span>
    </span>
  );
}
