import type { PageText } from "@shipcheck/core";

export const LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  maxPages: 5,
} as const;

export type ParseFailure =
  | { code: "too_large"; remedy: string }
  | { code: "not_a_pdf"; remedy: string }
  | { code: "too_many_pages"; remedy: string }
  | { code: "no_selectable_text"; remedy: string }
  | { code: "encrypted"; remedy: string }
  | { code: "damaged"; remedy: string }
  | { code: "empty"; remedy: string };

export interface ParseSuccess {
  readonly pages: readonly PageText[];
  readonly pageCount: number;
  readonly bytes: number;
}

export type ParseResult = { ok: true; value: ParseSuccess } | { ok: false; error: ParseFailure };

/** Reads the real file signature, not the extension. */
async function looksLikePdf(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  return (
    head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d
  );
}

/**
 * Parses the PDF in this browser. The bytes never leave the machine: there is
 * no upload, and the worker is served from our own origin.
 */
export async function parsePdf(file: File): Promise<ParseResult> {
  if (file.size === 0) {
    return { ok: false, error: { code: "empty", remedy: "That file has no content. Choose another." } };
  }
  if (file.size > LIMITS.maxBytes) {
    return {
      ok: false,
      error: {
        code: "too_large",
        remedy: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 5 MB. Remove images or split the document.`,
      },
    };
  }
  if (!(await looksLikePdf(file))) {
    return {
      ok: false,
      error: { code: "not_a_pdf", remedy: "That is not a PDF. Export your document as a PDF and try again." },
    };
  }

  const pdfjs = await import("pdfjs-dist");
  const workerUrl = new URL("pdfjs-dist/build/pdf.worker.mjs", import.meta.url);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl.toString();

  const bytes = new Uint8Array(await file.arrayBuffer());
  let document: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
  try {
    document = await pdfjs.getDocument({ data: bytes }).promise;
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("password")) {
      return {
        ok: false,
        error: { code: "encrypted", remedy: "That PDF is password protected. Save an unlocked copy and upload that." },
      };
    }
    return {
      ok: false,
      error: { code: "damaged", remedy: "That PDF could not be opened. Re-export it and try again." },
    };
  }

  try {
    if (document.numPages > LIMITS.maxPages) {
      return {
        ok: false,
        error: {
          code: "too_many_pages",
          remedy: `That document has ${String(document.numPages)} pages. The limit is 5. Upload the section that holds the requirements.`,
        },
      };
    }

    const pages: PageText[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      pages.push({
        page: number,
        text: content.items.map((item) => ("str" in item ? item.str : "")).join("\n"),
      });
      page.cleanup();
    }

    if (pages.every((page) => page.text.trim() === "")) {
      return {
        ok: false,
        error: {
          code: "no_selectable_text",
          remedy: "This PDF has no selectable text, so it is probably a scan. ShipCheck cannot read images of text.",
        },
      };
    }

    return { ok: true, value: { pages, pageCount: document.numPages, bytes: file.size } };
  } finally {
    await document.destroy();
  }
}
