/**
 * Builds the sample PRDs that the public site offers for download.
 * Run with: node scripts/build-sample-prds.mjs
 *
 * The rupee sign needs an embedded font, so the text is drawn with the bundled
 * DejaVu Sans in vendor/fonts. Output goes to apps/web/public/samples.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { BLANK_TEMPLATE, REFERENCE_DOCS, VOLTCART_PRD } from "./sample-prd-content.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "apps/web/public/samples");

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 64;
const INK = rgb(0.063, 0.094, 0.157);
const MUTED = rgb(0.278, 0.329, 0.404);

async function newDocument() {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(await readFile(join(root, "vendor/fonts/DejaVuSans.ttf")), {
    subset: true,
  });
  pdf.setTitle("Product requirements");
  pdf.setProducer("ShipCheck sample builder");
  return { pdf, regular };
}

function writer(page, font) {
  let y = A4.height - MARGIN;
  return {
    get y() {
      return y;
    },
    line(text, { size = 11, color = INK, gap = 6 } = {}) {
      page.drawText(text, { x: MARGIN, y, size, font, color });
      y -= size + gap;
    },
    space(amount = 10) {
      y -= amount;
    },
  };
}

async function buildVoltCartPrd() {
  const { pdf, regular } = await newDocument();

  VOLTCART_PRD.pages.forEach((section, index) => {
    const page = pdf.addPage([A4.width, A4.height]);
    const out = writer(page, regular);

    if (index === 0) {
      out.line(VOLTCART_PRD.title, { size: 20, gap: 8 });
      out.line(VOLTCART_PRD.subtitle, { size: 10, color: MUTED, gap: 14 });
      for (const paragraph of VOLTCART_PRD.intro) out.line(paragraph, { size: 10, color: MUTED, gap: 3 });
      out.space(14);
    }

    out.line(section.heading, { size: 14, gap: 10 });
    for (const requirement of section.requirements) {
      out.line(`${requirement.id}  ${requirement.title}`, { size: 12, gap: 5 });
      for (const line of requirement.lines) out.line(line, { size: 10, color: MUTED, gap: 3 });
      out.space(10);
    }

    page.drawText(`Page ${String(index + 1)} of ${String(VOLTCART_PRD.pages.length)}`, {
      x: MARGIN,
      y: 40,
      size: 9,
      font: regular,
      color: MUTED,
    });
  });

  return pdf.save();
}

async function buildBlankTemplate() {
  const { pdf, regular } = await newDocument();
  const page = pdf.addPage([A4.width, A4.height]);
  const out = writer(page, regular);
  out.line(BLANK_TEMPLATE.title, { size: 20, gap: 8 });
  out.line(BLANK_TEMPLATE.subtitle, { size: 10, color: MUTED, gap: 14 });
  for (const paragraph of BLANK_TEMPLATE.intro) out.line(paragraph, { size: 10, color: MUTED, gap: 3 });
  out.space(16);
  for (const block of BLANK_TEMPLATE.blocks) out.line(block === "" ? " " : block, { size: 11, gap: 4 });
  return pdf.save();
}

async function buildReference(doc) {
  const { pdf, regular } = await newDocument();
  const page = pdf.addPage([A4.width, A4.height]);
  const out = writer(page, regular);
  out.line(doc.title, { size: 18, gap: 12 });
  for (const line of doc.body) out.line(line === "" ? " " : line, { size: 10, color: MUTED, gap: 4 });
  return pdf.save();
}

async function main() {
  await mkdir(outDir, { recursive: true });

  const written = [];
  const voltcart = await buildVoltCartPrd();
  await writeFile(join(outDir, "VoltCart_Sample_PRD.pdf"), voltcart);
  written.push(["VoltCart_Sample_PRD.pdf", voltcart.length]);

  const blank = await buildBlankTemplate();
  await writeFile(join(outDir, "PRD_Blank_Template.pdf"), blank);
  written.push(["PRD_Blank_Template.pdf", blank.length]);

  for (const doc of REFERENCE_DOCS) {
    const bytes = await buildReference(doc);
    await writeFile(join(outDir, doc.file), bytes);
    written.push([doc.file, bytes.length]);
  }

  for (const [name, size] of written) {
    console.log(`${name}  ${String(Math.round(size / 1024))} kB`);
  }
}

await main();
