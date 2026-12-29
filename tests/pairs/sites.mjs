/**
 * Six small sites, each written with one switch per feature. `on("x")` is true
 * only in the copy where feature x, and nothing else, has been changed. Copies
 * are served on ports of their own, so no address gives away which one it is.
 */
import { createServer } from "node:http";

const page = (name, menu, heading, body, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${heading} | ${name}</title>
<style>body{font-family:sans-serif;max-width:900px;margin:0 auto;padding:16px}nav a{margin-right:12px}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:6px}.tile{border:1px solid #ccc;padding:10px;margin:8px 0}[hidden]{display:none!important}</style></head>
<body><header><p><strong>${name}</strong></p><nav aria-label="Main">${menu.map(([to, text]) => `<a href="${to}">${text}</a>`).join("")}</nav></header>
<main><h1>${heading}</h1>${body}</main><footer><p>${name}. All rights reserved.</p></footer>${script === "" ? "" : `<script>${script}</script>`}</body></html>`;

/* 1. A ferry line: fares by route, a timetable, luggage, a booking look-up. */
function ferry(on) {
  const menu = [["/", "Home"], ["/fares", "Fares"], ["/timetable", "Timetable"], ["/luggage", "Luggage"], ["/manage", "Manage booking"]];
  const show = (heading, body, script) => page("Skerry Line", menu, heading, body, script);
  return {
    "/": () => show("Sail to the islands", "<p>Three ships, forty sailings a week and a warm saloon.</p>"),
    "/fares": () => show("Fares", `<p>Prices last checked in March. A coffee on board costs £3.</p><table><thead><tr><th>Route</th><th>Foot passenger</th><th>Car and driver</th></tr></thead><tbody>
      <tr><td>Oban to Craignure</td><td>${on("foot-fare") ? "£6.40" : "£4.60"}</td><td>${on("car-fare") ? "€18.50" : "£18.50"}</td></tr>
      <tr><td>Mallaig to Armadale</td><td>£3.90</td><td>£12.20</td></tr></tbody></table>`),
    "/timetable": () => show("Timetable", `<div class="tile"><h2>Oban to Craignure</h2><dl><dt>Crossing time</dt><dd>${on("crossing") ? "46 hours" : "46 minutes"}</dd><dt>First sailing</dt><dd>${on("first-sailing") ? "To be confirmed" : "07:15"}</dd></dl></div>
      <div class="tile"><h2>Mallaig to Armadale</h2><dl><dt>Crossing time</dt><dd>30 minutes</dd><dt>First sailing</dt><dd>08:40</dd></dl></div>`),
    "/luggage": () => show("Luggage", `<p>Each foot passenger may bring ${on("luggage") ? "32 kg" : "23 kg"} of luggage free of charge.</p><p>${on("bikes") ? "Bicycles are not carried on any sailing." : "Bicycles travel free on every sailing."}</p>`),
    "/manage": () => show("Manage booking", `<form id="f" novalidate><p><label for="ref">Booking reference</label> <input id="ref" name="ref"></p><p><label for="name">Surname</label> <input id="name" name="name"></p><button type="submit">Find booking</button></form><p id="m" role="status"></p>`,
      `document.getElementById("f").addEventListener("submit",(e)=>{e.preventDefault();const r=document.getElementById("ref").value.trim();const m=document.getElementById("m");
       if(${on("reference") ? "false" : "r.length<6"}){m.textContent="A booking reference has at least 6 characters.";return}m.textContent="Thank you. We have received your request.";});`),
  };
}

/* 2. A museum: visiting facts, exhibitions with a floor filter. */
function museum(on) {
  const menu = [["/", "Welcome"], ["/visit", "Plan your visit"], ["/exhibitions", "Exhibitions"], ["/join", "Membership"]];
  const show = (heading, body, script) => page("Tannery Museum", menu, heading, body, script);
  const shows = [["Threads of Harris", "Ground floor", "14 June 2027", "tweed"], ["Salt and Smoke", "First floor", "2 May 2027", "smoke"], ["The Glass Orchard", "First floor", "30 September 2027", "glass"], ["Letters Home", "Ground floor", "11 January 2027", "letters"]];
  return {
    "/": () => show("A museum of making", "<p>Looms, kilns and glass furnaces under one roof.</p>"),
    "/visit": () => show("Plan your visit", `<h2>Admission</h2><ul><li>Adult: ${on("adult") ? "$14" : "$12"}</li><li>Child: ${on("child") ? "" : "$5"}</li></ul><h2>Getting here</h2><p>${on("lift") ? "There is no step-free access to the upper floors." : "There is step-free access to the upper floors."}</p><dl><dt>Telephone</dt><dd>${on("phone") ? "See our leaflet" : "01631 555 0147"}</dd></dl>`),
    "/exhibitions": () => show("Exhibitions", `<label for="floor">Floor</label> <select id="floor"><option>All floors</option><option>Ground floor</option><option>First floor</option></select><div id="list"></div>`,
      `const all=${JSON.stringify(shows)};const box=document.getElementById("list");const draw=()=>{const f=document.getElementById("floor").value;box.innerHTML=all.filter((s)=>f==="All floors"||${on("floor") ? `(s[1]===f||s[0]==="Letters Home")` : "s[1]===f"}).map((s)=>'<div class="tile"><h2><a href="/show?n='+all.indexOf(s)+'">'+s[0]+'</a></h2><p>'+s[1]+'</p>'+(${on("closing") ? `s[0]==="The Glass Orchard"` : "false"}?"":'<p>Closes: '+s[2]+'</p>')+'</div>').join("")};document.getElementById("floor").addEventListener("change",draw);draw();`),
    "/show": (query) => { const s = shows[Number(query.get("n"))] ?? shows[0]; return show(s[0], `<dl><dt>Floor</dt><dd>${s[1]}</dd><dt>Curator</dt><dd>${on("curator") ? "TBC" : "Morag Sinclair"}</dd></dl><p>An exhibition about ${s[3]}.</p>`); },
    "/join": () => show("Membership", `<div class="tile"><h2>Friend</h2><p>${on("friend") ? "$45 per month" : "$45 per year"}</p><p>${on("guests") ? "Early booking" : "Bring one guest free"}</p></div><div class="tile"><h2>Patron</h2><p>$120 per year</p><p>Bring one guest free</p></div>`),
  };
}

/* 3. A veterinary practice: fees, people, a request form. */
function vet(on) {
  const menu = [["/", "Home"], ["/fees", "Fees"], ["/team", "Our team"], ["/request", "Request a visit"]];
  const show = (heading, body, script) => page("Fernbank Vets", menu, heading, body, script);
  const team = [["Priya Nair", "Surgeon"], ["Tom Ellery", "Nurse"], ["Ines Duarte", "Dentist"]];
  return {
    "/": () => show("Care for small animals", "<p>We see cats, dogs and rabbits. Our phones are open day and night.</p>"),
    "/fees": () => show("Fees", `<table><thead><tr><th>Treatment</th><th>Fee</th><th>Time needed</th></tr></thead><tbody><tr><td>Vaccination</td><td>${on("vaccine") ? "£58" : "£42"}</td><td>15 minutes</td></tr><tr><td>Dental clean</td><td>${on("dental") ? "£42" : "£185"}</td><td>${on("dental-time") ? "" : "90 minutes"}</td></tr><tr><td>Microchip</td><td>£20</td><td>10 minutes</td></tr></tbody></table>`),
    "/team": () => show("Our team", team.map(([name, job], i) => `<div class="tile"><h2>${name}</h2><p>${job}</p><a href="${on("profile") ? "/fees" : `/person?n=${i}`}">View profile</a></div>`).join("")),
    "/person": (query) => { const [name, job] = team[Number(query.get("n"))] ?? team[0]; return show(name, `<dl><dt>Role</dt><dd>${job}</dd><dt>Registration number</dt><dd>${on("registration") ? "pending" : "7214583"}</dd></dl>`); },
    "/request": () => show("Request a visit", `<form id="f" novalidate><p><label for="pet">Pet name</label> <input id="pet" name="pet"></p><p><label for="mail">Email</label> <input id="mail" name="mail" type="email"></p><p><label><input type="checkbox" id="ok"> I agree to the practice terms</label></p><button type="submit" id="go" ${on("terms") ? "" : "disabled"}>Send request</button></form><p id="m" role="status"></p>`,
      `const go=document.getElementById("go");document.getElementById("ok").addEventListener("change",(e)=>{go.disabled=!e.target.checked});
       document.getElementById("f").addEventListener("submit",(e)=>{e.preventDefault();const m=document.getElementById("m");const mail=document.getElementById("mail").value;
       if(${on("email") ? "false" : "!mail.includes('@')"}){m.textContent="Enter a valid email address.";return}m.textContent=${on("thanks") ? `"Request logged."` : `"Thank you. We will ring you within one working day."`};});`),
  };
}

/* 4. A restaurant: a menu with diets, a search, allergens. */
function restaurant(on) {
  const menu = [["/", "Home"], ["/menu", "Menu"], ["/gift", "Gift cards"]];
  const show = (heading, body, script) => page("Copper Ladle", menu, heading, body, script);
  const dishes = [["Smoked aubergine", "Vegan", 410, "sesame", 11], ["Lamb shoulder", "Meat", 890, "none", 24], ["Barley risotto", "Vegetarian", 620, "gluten", 9], ["Lentil dal", "Vegan", 530, "mustard", 13], ["Lamb kofta", "Meat", 710, "egg", 16]];
  return {
    "/": () => show("Cooked over fire", "<p>Supper from five until late. Our 620 regulars will tell you about the bread.</p>"),
    "/menu": () => show("Menu", `<p><label for="q">Search dishes</label> <input id="q" type="search"> <label for="diet">Diet</label> <select id="diet"><option>Any diet</option><option>Vegan</option><option>Vegetarian</option><option>Meat</option></select> <label for="by">Sort by</label> <select id="by"><option>Our choice</option><option>Price: low to high</option></select></p><div id="list"></div>`,
      `const all=${JSON.stringify(dishes)};const v=(id)=>document.getElementById(id).value;const draw=()=>{const q=v("q").toLowerCase();let l=all.filter((d)=>${on("dish-search") ? `(q===""||d[0].toLowerCase().startsWith(q.slice(0,1)))` : "d[0].toLowerCase().includes(q)"}&&(v("diet")==="Any diet"||${on("diet") ? "true" : `d[1]===v("diet")`}));
       if(v("by")!=="Our choice")l=[...l].sort((a,b)=>${on("price-sort") ? "String(a[4]).localeCompare(String(b[4]))" : "a[4]-b[4]"});
       document.getElementById("list").innerHTML=l.length===0?${on("no-dish") ? `""` : `"<p>No dishes found.</p>"`}:l.map((d)=>'<div class="tile"><h2>'+d[0]+'</h2><p>'+d[1]+'</p><p>£'+d[4]+'</p><p>Energy: '+${on("energy") ? `(d[0]==="Lentil dal"?"-":d[2]+" kcal")` : `d[2]+" kcal"`}+'</p><a href="/dish?n='+all.indexOf(d)+'">See dish</a></div>').join("")};
       for(const id of ["q","diet","by"])document.getElementById(id).addEventListener("input",draw);draw();`),
    "/dish": (query) => { const d = dishes[Number(query.get("n"))] ?? dishes[0]; return show(d[0], `<dl><dt>Diet</dt><dd>${d[1]}</dd><dt>${on("allergens") ? "Chef" : "Allergens"}</dt><dd>${on("allergens") ? "Bo Lindqvist" : d[3]}</dd></dl><p>Finished over charcoal.</p>`); },
    "/gift": () => show("Gift cards", `<p>Gift cards are valid for ${on("gift-valid") ? "12 days" : "12 months"} from the day you buy them.</p><p>The smallest gift card is ${on("gift-min") ? "£5" : "£15"}.</p>`),
  };
}

/* 5. A lettings agent: homes with rents and sizes. */
function lettings(on) {
  const menu = [["/", "Home"], ["/homes", "Homes to rent"], ["/landlords", "For landlords"]];
  const show = (heading, body, script) => page("Quayside Lettings", menu, heading, body, script);
  const homes = [["Lantern Loft", 1150, 2, 64, "D"], ["Mill Cottage", 980, 3, 82, "C"], ["Harbour Flat", 1420, 1, 47, "B"], ["Rope Walk House", 2100, 4, 131, "C"]];
  const list = on("home-count") ? homes.slice(0, 3) : homes;
  return {
    "/": () => show("Find a home by the water", "<p>We have let homes on the quay since 1998.</p>"),
    "/homes": () => show("Homes to rent", `<p><label for="s">Order</label> <select id="s"><option>Newest</option><option>Largest first</option></select></p><ul id="list"></ul>`,
      `const all=${JSON.stringify(list)};const draw=()=>{const s=document.getElementById("s").value;const l=s==="Newest"?all:[...all].sort((a,b)=>${on("size-sort") ? "a[3]-b[3]" : "b[3]-a[3]"});document.getElementById("list").innerHTML=l.map((h)=>'<li class="tile"><h2>'+h[0]+'</h2><p>£'+h[1]+${on("rent-period") ? `" per week"` : `" per month"`}+'</p><p>'+h[3]+' m²</p><a href="/home?n='+all.indexOf(h)+'">View home</a></li>').join("")};document.getElementById("s").addEventListener("change",draw);draw();`),
    "/home": (query) => { const h = homes[Number(query.get("n"))] ?? homes[0]; return show(h[0], `<dl><dt>Bedrooms</dt><dd>${h[2]}</dd><dt>Deposit</dt><dd>${on("deposit") ? "Ask the branch" : `£${h[1]}`}</dd>${on("energy-rating") ? "" : `<dt>Energy rating</dt><dd>${h[4]}</dd>`}</dl><p>${on("deposit") ? `Rent is £${h[1]} per month. ` : ""}Close to the ferry steps.</p>`); },
    "/landlords": () => show("For landlords", `<h2>Management</h2><p>Our management fee is ${on("fee-rate") ? "15%" : "10%"} of the rent.</p><h2>Let only</h2><p>Our let-only fee is 6% of the rent.</p><p><a href="${on("guide") ? "/homes" : "/guide"}">Landlord guide</a></p>`),
    "/guide": () => show("Landlord guide", "<p>Everything to do before the keys change hands.</p>"),
  };
}

/* 6. A conference: tickets, a programme, speakers. */
function conference(on) {
  const menu = [["/", "Overview"], ["/tickets", "Tickets"], ["/programme", "Programme"], ["/venue", "Venue"]];
  const show = (heading, body, script) => page("Northlight Conference", menu, heading, body, script);
  const talks = [["Maps that listen", "Ada Brandt", "Design"], ["Slow software", "Kwame Osei", "Engineering"], ["Testing the tide", "Lena Fischer", "Engineering"], ["Ink and pixels", "Rui Tavares", "Design"]];
  return {
    "/": () => show("Two days of ideas", `<dl><dt>Dates</dt><dd>${on("dates") ? "9 October 2027" : "19 October 2027"}</dd></dl><p>Last year 640 people came.</p>`),
    "/tickets": () => show("Tickets", `<div class="tile"><h2>Student pass</h2><p>${on("student") ? "€240" : "€90"}</p><p>${on("workshops") ? "Talks only" : "Talks and workshops"}</p></div><div class="tile"><h2>Standard pass</h2><p>${on("standard") ? "$240" : "€240"}</p><p>Talks and workshops</p></div>`),
    "/programme": () => show("Programme", `<div role="group" aria-label="Track"><button type="button" aria-pressed="true">All tracks</button><button type="button" aria-pressed="false">Design</button><button type="button" aria-pressed="false">Engineering</button></div><ul id="list"></ul>`,
      `const all=${JSON.stringify(talks)};const bs=[...document.querySelectorAll("[role=group] button")];const draw=(t)=>{document.getElementById("list").innerHTML=all.filter((s)=>t==="All tracks"||${on("track") ? `s[2]!==t` : "s[2]===t"}).map((s)=>'<li class="tile"><h2><a href="/talk?n='+all.indexOf(s)+'">'+s[0]+'</a></h2><p>'+s[2]+'</p></li>').join("")};
       for(const b of bs)b.addEventListener("click",()=>{for(const o of bs)o.setAttribute("aria-pressed",String(o===b));draw(b.textContent)});draw("All tracks");`),
    "/talk": (query) => { const s = talks[Number(query.get("n"))] ?? talks[0]; return show(s[0], `<dl><dt>Speaker</dt><dd>${on("speaker") ? "Speaker name" : s[1]}</dd><dt>Room</dt><dd>${on("room") ? "" : "Aurora Hall"}</dd></dl><p>A talk on the ${s[2].toLowerCase()} track.</p>`); },
    "/venue": () => show("Venue", `<h2>Aurora Hall</h2><p>Aurora Hall seats ${on("seats") ? "40" : "400"} people.</p><h2>Studio</h2><p>The Studio seats 40 people.</p><p>${on("parking") ? "Parking is available nearby for a charge." : "Parking is free for ticket holders."}</p>`),
  };
}

const MAKERS = { ferry, museum, vet, restaurant, lettings, conference };

/** Serves one copy of a site, with one feature changed or none. */
export async function serve(site, changed) {
  const routes = MAKERS[site]((feature) => feature === changed);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const make = routes[url.pathname];
    response.writeHead(make === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    response.end(make === undefined ? "<!doctype html><title>Not found</title><h1>Page not found</h1>" : make(url.searchParams));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}
