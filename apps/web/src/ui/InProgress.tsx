export function InProgress({
  feature,
  sprint,
}: {
  readonly feature: string;
  readonly sprint: string;
}): JSX.Element {
  return (
    <p
      role="status"
      className="rounded-card border border-hairline bg-[#F9FAFB] px-4 py-3 text-sm text-muted"
    >
      <strong className="font-semibold text-ink">In progress.</strong> {feature} is not built yet.
      It arrives in {sprint}. Nothing on this page reports a real test result.
    </p>
  );
}
