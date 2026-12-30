import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeOnePagePdf } from "./make-pdf.js";

/**
 * The requirement documents for the three non-commerce fixtures, written the
 * way a product manager writes them — plain numbering, ordinary sentences, a
 * section heading, and a mixture of behaviour that works, behaviour that is
 * broken, and behaviour nobody can check by looking at a page.
 *
 * They are built as real PDFs so the end-to-end proofs read a file through the
 * same parser a person's upload goes through, rather than being handed
 * requirement objects a test wrote.
 *
 * The rupee mark is not in the base-14 font set, so these documents say
 * "salary range" rather than quoting a figure; the rupee path is proved
 * separately against the real sample PRD.
 */
export const DOMAIN_PRDS: Readonly<Record<string, readonly string[]>> = {
  careers: [
    "Northwind Careers - product requirements",
    "",
    "Search and filtering",
    "1. Searching for a job title lists the roles whose title contains it,",
    "   whatever the capitalisation used.",
    "2. Choosing a city shows only the roles in that city.",
    '3. Opening a role with "View role" shows the salary range for that role.',
    "",
    "Publishing",
    "4. A newly approved role appears on the site within 24 hours.",
    "5. The page must not scroll sideways on a narrow screen.",
  ],
  help: [
    "Northwind Help Centre - product requirements",
    "",
    "Finding an answer",
    "1. Searching the help centre for refund shows the articles about refunds.",
    "2. Searching for a word no article uses says that nothing matched.",
    "",
    "Contacting support",
    "3. The email field rejects an address with no dot after the at sign, and",
    "   shows a visible message saying so.",
    "4. The send button stays disabled until a topic is chosen.",
    "5. A reply email arrives within one hour of the message being sent.",
  ],
  courses: [
    "Northwind Learning - product requirements",
    "",
    "Browsing the catalogue",
    "1. The course list is shown once the catalogue has loaded.",
    "2. Choosing a level shows only the courses at that level.",
    "3. Sorting by newest first lists the most recently published course first.",
    "4. Searching for a word no course title uses says that nothing matched.",
    "5. Opening a course from the filtered list shows the level of that course.",
    "",
    "Quality",
    "6. The catalogue should be user friendly and quick.",
  ],
};

/**
 * Writes the three PDFs to tests/fixtures/prd. The PDFs are not tracked (the
 * repository ignores every PDF), so the end-to-end proof calls this before it
 * reads them, and a fresh checkout needs nothing extra.
 */
export async function writeDomainPrds(): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  // A fresh checkout has no folder for them either, since it holds only PDFs.
  await mkdir(join(here, "prd"), { recursive: true });
  for (const [name, lines] of Object.entries(DOMAIN_PRDS)) {
    const path = join(here, "prd", `${name}.pdf`);
    await writeFile(path, makeOnePagePdf(lines));
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith("make-domain-prds.ts")) {
  await writeDomainPrds();
  console.log("wrote the domain PRDs");
}
