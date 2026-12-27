import type { ReportSnapshot } from "@shipcheck/core";

/**
 * The export is built only when it is asked for. The renderer and the fonts
 * are a large download, so they are fetched on the first request and not
 * before, and the file is produced from the same snapshot the screen reads.
 */

/** Never a path, never a query string, always ending the way the brief says. */
export function safeFileName(projectName: string): string {
  const base = projectName
    .normalize("NFKD")
    .replace(/[^\w\s-]/gu, "")
    .trim()
    .replace(/\s+/gu, "_")
    .replace(/_+/gu, "_")
    .slice(0, 48);
  return `${base === "" ? "Project" : base}_Validation_Report.pdf`;
}

let fontsRegistered = false;

export async function buildReportPdf(report: ReportSnapshot): Promise<Blob> {
  const [{ Font, pdf }, { ReportDocument }] = await Promise.all([
    import("@react-pdf/renderer"),
    import("./ReportDocument.js"),
  ]);

  if (!fontsRegistered) {
    // Served from this site, so ₹ renders with a face we ship rather than
    // whatever the reader's machine happens to have.
    Font.register({
      family: "DejaVu",
      fonts: [
        { src: "/fonts/DejaVuSans.ttf" },
        { src: "/fonts/DejaVuSans-Bold.ttf", fontWeight: 700 },
      ],
    });
    fontsRegistered = true;
  }

  return pdf(<ReportDocument report={report} />).toBlob();
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // The object URL is the only temporary thing this creates, and it goes now.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}
