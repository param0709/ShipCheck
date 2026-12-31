/**
 * Said wherever the testing service cannot be reached. It names what happened,
 * says that nothing was run or invented, and offers the one thing to do.
 */
export function ServiceUnavailable({
  message = "ShipCheck could not reach its cloud service, so no test can run right now. Nothing has been run and no result has been made up. Check your connection and press Retry. Your work in this tab is kept.",
  retrying,
  onRetry,
}: {
  readonly message?: string;
  readonly retrying: boolean;
  readonly onRetry: () => void;
}): JSX.Element {
  return (
    <div role="alert" className="rounded-card border border-[#FEC84B] bg-[#FFFAEB] p-4 text-sm text-[#B54708]">
      <p className="font-semibold">The testing service is unavailable</p>
      <p className="mt-1">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className="mt-3 rounded-card bg-action px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
      >
        {retrying ? "Checking…" : "Retry"}
      </button>
    </div>
  );
}
