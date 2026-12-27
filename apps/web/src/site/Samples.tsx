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
  {
    file: "Reference_QuickCommerce_PRD.pdf",
    name: "Quick commerce example",
    note: "Reference only · testing unavailable",
    supported: false,
  },
  {
    file: "Reference_Travel_PRD.pdf",
    name: "Travel example",
    note: "Reference only · testing unavailable",
    supported: false,
  },
  {
    file: "Reference_FoodDelivery_PRD.pdf",
    name: "Food delivery example",
    note: "Reference only · testing unavailable",
    supported: false,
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
