export const SAMPLE_FILES = [
  {
    file: "VoltCart_Sample_PRD.pdf",
    name: "VoltCart sample PRD",
    note: "Ten numbered requirements for the demo shop. Use this one to try ShipCheck.",
    supported: true,
  },
  {
    file: "PRD_Blank_Template.pdf",
    name: "Blank template",
    note: "An empty document in the shape ShipCheck reads best.",
    supported: true,
  },
] as const;

export function Samples(): JSX.Element {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {SAMPLE_FILES.map((sample) => (
        <li key={sample.file} className="rounded-card border border-hairline p-4">
          <a
            href={`/samples/${sample.file}`}
            download
            className="font-semibold text-action underline-offset-2 hover:underline"
          >
            {sample.name}
          </a>
          <p className={`mt-1 text-sm ${sample.supported ? "text-muted" : "text-[#B54708]"}`}>
            {sample.note}
          </p>
        </li>
      ))}
    </ul>
  );
}
