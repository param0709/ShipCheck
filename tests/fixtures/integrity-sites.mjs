/**
 * Task 7E.1A — sites for compound and universal requirements.
 *
 * Each site is served as an unchanged copy or as a variant with one thing
 * changed. Nothing in the product reads this file; it is test data only.
 */
import { createServer } from "node:http";

const page = (title, body, menu) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><header><nav aria-label="Main">${menu}</nav></header><main><h1>${title}</h1>${body}</main></body></html>`;

/** A software company's plans. */
function plans(variant) {
  const menu = '<a href="/">Home</a> <a href="/pricing">Pricing</a> <a href="/about">About</a>';
  const team = {
    price: variant === "price" ? "$35 per month" : "$29 per month",
    storage: variant === "storage" ? "5 GB storage" : variant === "no-storage" ? "" : "Unlimited storage",
  };
  return {
    "/": () => page("Brightdesk", "<p>Help desk software for small teams.</p>", menu),
    "/about": () => page("About Brightdesk", "<p>We build help desk software in Leeds.</p>", menu),
    "/pricing": () => page("Pricing", `<section class="plan"><h2>Team plan</h2><p>${team.price}</p>${team.storage === "" ? "" : `<p>${team.storage}</p>`}<p>Email support</p></section><section class="plan"><h2>Pro plan</h2><p>$99 per month</p><p>Unlimited storage</p><p>Phone support</p></section>`, menu),
  };
}

/** A clinic's staff, each with a profile page. */
function staff(variant) {
  const menu = '<a href="/">Home</a> <a href="/team">Our team</a> <a href="/contact">Contact</a>';
  const people = [["Priya Nair", "Surgeon", "7214583"], ["Tom Ellery", "Nurse", "6620917"], ["Ines Duarte", "Dentist", "5098342"]];
  const number = (index, value) => {
    if (variant === "none") return null;
    if (variant === "first" && index === 0) return "";
    if (variant === "second" && index === 1) return null;
    if (variant === "last" && index === people.length - 1) return "pending";
    return value;
  };
  const href = (index) => (variant === "wrong-link" && index === people.length - 1 ? "/contact" : `/person?n=${String(index)}`);
  const more = variant === "more" ? '<p>Showing 1–3 of 5 team members</p><a href="/team?page=2">Next page</a>' : "";
  return {
    "/": () => page("Harbour Vets", "<p>A small animal clinic.</p>", menu),
    "/contact": () => page("Contact us", "<p>Call 0113 496 0000. Every vet here is registered with the college.</p>", menu),
    "/team": () => page("Our team", `<ul>${people.map(([name, job], index) => `<li class="card"><h2><a href="${href(index)}">${name}</a></h2><p>${job}</p></li>`).join("")}</ul>${more}`, menu),
    "/person": (query) => {
      const index = Number(query.get("n"));
      const [name, job, value] = people[index] ?? people[0];
      const shown = number(index, value);
      return page(name, `<dl><dt>Role</dt><dd>${job}</dd>${shown === null ? "" : `<dt>Registration number</dt><dd>${shown}</dd>`}</dl>`, menu);
    },
  };
}

const MAKERS = { plans, staff };

/** Serves one copy of a site, unchanged (variant null) or with one thing changed. */
export async function serve(site, variant) {
  const routes = MAKERS[site](variant);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const make = routes[url.pathname];
    response.writeHead(make === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    response.end(make === undefined ? page("Page not found", "<p>Nothing here.</p>", "") : make(url.searchParams));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${String(server.address().port)}`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}
