/**
 * Evidence check, added AFTER the freeze and scored separately.
 *
 * A right verdict can rest on the wrong evidence. Each verdict the engine got
 * right is tested by turning that one feature the other way round (a defect is
 * repaired, a healthy feature is broken) and running the same engine again. A
 * verdict that does not move was never about the feature. Writes a full copy
 * of the benchmark with changed pages; the frozen files are not touched.
 *
 *   node tests/heldout/flip.mjs <targetDir> <A|B>
 */
import { cp, readFile, writeFile } from "node:fs/promises";
const [target, round] = process.argv.slice(2);
const nav = (page, from, to) => [page, from, to];
export const FLIPS = {
  A: {
    "commerce-07": [nav("commerce/index.html", ">TBC<", ">Hand wash only<")],
    "commerce-10": [nav("commerce/index.html", "header,main,footer{", ".grid{min-width:1500px}header,main,footer{")],
    "careers-03": [nav("careers/vacancy.html", "<th>Closing date</th><td></td>", "<th>Closing date</th><td>30 June 2026</td>")],
    "careers-04": [nav("careers/vacancy.html", "Competitive, plus 25 days of holiday", "$48,000 per year")],
    "careers-06": [nav("careers/culture.html", "<title>Life at Tidewater</title>", "<title>How we hire - Tidewater Jobs</title>"), nav("careers/culture.html", "<h1>Life at Tidewater</h1><p>We hire people who love the sea. Crews eat together and share the watch.</p>", "<h1>How we hire</h1><p>The hiring process has three steps: apply, meet the crew, and receive an offer.</p>")],
    "careers-07": ["index", "vacancies", "culture", "vacancy", "benefits"].map((p) => nav(`careers/${p}.html`, '<a href="/benefits">', '<a href="/culture">')),
    "education-01": [nav("education/index.html", ".startsWith(q)", ".includes(q)")],
    "education-04": [nav("education/index.html", "<dd>${c[4]}</dd>", "<dd></dd>")],
    "education-05": [nav("education/index.html", "<dt>Weeks</dt><dd>-</dd>", "<dt>Weeks</dt><dd>10</dd>")],
    "education-07": [nav("education/fees.html", "Students under 19 pay no tuition fee.", "Students under 19 pay the full tuition fee.")],
    "education-08": [nav("education/index.html", '"Daytime",310,""', '"Daytime",310,"25 January 2027"')],
    "help-02": [nav("help/index.html", '</article>`).join("")', '</article>`).join("")||"<p>Nothing found.</p>"')],
    "help-05": [nav("help/contact.html", "Opening hours: Monday to Friday, 9am to 5pm", "Opening hours:")],
    "help-09": [nav("help/refunds.html", "up to 5 working days", "up to 25 working days")],
    "directory-05": [nav("directory/index.html", '"555 0129",""', '"555 0129","4.3"'), nav("directory/index.html", '"555 0135",""', '"555 0135","4.4"')],
    "saas-03": [nav("saas/pricing.html", "$12 per month", "$14 per month")],
    "saas-04": [nav("saas/pricing.html", 's.textContent="$120 per year";t.textContent="$390 per year"', "")],
    "saas-10": [nav("saas/security.html", "All customer data is encrypted at rest and in transit.", "All customer data is stored without encryption.")],
    "saas-11": [nav("saas/app.html", "<strong>5</strong>", "<strong>3</strong>")],
    "forms-02": [nav("forms/index.html", '<input id="zp"></p>', '<input id="zp"><br><span class="err" id="e-zp" role="alert"></span></p>'), nav("forms/index.html", "const chk={", 'const chk={zp(){return zp.value===""||/^[0-9]{5}$/.test(zp.value)?"":"Enter a valid five digit ZIP code."},'), nav("forms/index.html", 'em.onblur=()=>show("em");', 'em.onblur=()=>show("em");zp.onblur=()=>show("zp");')],
    "forms-06": [nav("forms/index.html", "Your reference number is </p>", "Your reference number is BR-10482</p>")],
    "forms-09": [nav("forms/fees.html", "$85", "$95")],
    "forms-10": ["index", "fees", "guidance"].map((p) => nav(`forms/${p}.html`, '<a href="/guidance">', '<a href="/fees">')),
  },
  B: {
    "saas-01": ["index", "app", "security", "pricing"].map((p) => nav(`saas/${p}.html`, '<a href="/pricing">', '<a href="/security">')),
    "forms-05": [nav("forms/index.html", "dc.onchange=()=>sm.disabled=!dc.checked;", "")],
  },
};
await cp(new URL(".", import.meta.url), target, { recursive: true });
for (const [id, edits] of Object.entries(FLIPS[round])) {
  for (const [file, from, to] of edits) {
    const path = `${target}/sites/${file}`;
    const body = await readFile(path, "utf8");
    if (body.split(from).length !== 2) throw new Error(`${id}: ${file} does not hold the text exactly once`);
    await writeFile(path, body.replace(from, () => to));
  }
}
console.log(`round ${round}: ${Object.keys(FLIPS[round]).length} features turned round:`, Object.keys(FLIPS[round]).join(" "));
