/** Checks the sites themselves, with no part of the engine: each change alters what is served, and only that. */
import { DOCUMENTS } from "./spec.mjs";
import { serve } from "./sites.mjs";
const PATHS = { bikes: ["/", "/hire", "/bikes", "/bike?n=0", "/depots", "/account"], school: ["/", "/terms", "/clubs", "/fees"], bank: ["/", "/limits", "/cards", "/help"] };
const read = async (site, changed) => { const copy = await serve(site, changed); const all = []; for (const path of PATHS[site]) all.push(await (await fetch(new URL(path, copy.url))).text()); await copy.close(); return all; };
let bad = 0, count = 0;
for (const [site, { rules }] of Object.entries(DOCUMENTS)) {
  const plain = await read(site, null);
  for (const [feature] of rules) {
    count += 1;
    const differing = (await read(site, feature)).filter((text, index) => text !== plain[index]).length;
    if (differing !== 1) { bad += 1; console.log(site, feature, "changes", differing, "pages"); }
  }
}
console.log(`${count} changes, ${bad} not confined to one page`);
process.exitCode = bad === 0 ? 0 : 1;
