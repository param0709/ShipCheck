/** Checks the sites themselves, with no part of the engine: each change alters what is served, and only that. */
import { DOCUMENTS } from "./spec.mjs";
import { serve } from "./sites.mjs";
const PATHS = { ferry: ["/", "/fares", "/timetable", "/luggage", "/manage"], museum: ["/", "/visit", "/exhibitions", "/show?n=0", "/join"], vet: ["/", "/fees", "/team", "/person?n=0", "/request"], restaurant: ["/", "/menu", "/dish?n=0", "/gift"], lettings: ["/", "/homes", "/home?n=0", "/landlords", "/guide"], conference: ["/", "/tickets", "/programme", "/talk?n=0", "/venue"] };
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
