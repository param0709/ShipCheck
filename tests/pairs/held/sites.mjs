/**
 * Three further sites, written only after the engine was finished and run once.
 * Same shape as the first set: `on("x")` is true in the copy where feature x,
 * and nothing else, was changed. Wordings share nothing with the first set.
 */
import { createServer } from "node:http";

const page = (name, menu, heading, body, script = "") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${heading} | ${name}</title>
<style>body{font-family:Verdana,sans-serif;max-width:860px;margin:0 auto;padding:14px}nav a{margin-right:14px}table{border-collapse:collapse}td,th{border:1px solid #999;padding:5px}.box{border:1px solid #ddd;padding:9px;margin:6px 0}</style></head>
<body><header><p><b>${name}</b></p><nav aria-label="Site">${menu.map(([to, text]) => `<a href="${to}">${text}</a>`).join("")}</nav></header>
<main><h1>${heading}</h1>${body}</main>${script === "" ? "" : `<script>${script}</script>`}</body></html>`;

/* A bike-hire company. */
function bikes(on) {
  const menu = [["/", "Start"], ["/hire", "Hire charges"], ["/bikes", "Our bikes"], ["/depots", "Depots"], ["/account", "Open an account"]];
  const show = (heading, body, script) => page("Tideway Cycles", menu, heading, body, script);
  const fleet = [["Harbour Roadster", "Hybrid", 14, 3], ["Fen Tourer", "Touring", 19, 1], ["Marsh Cargo", "Cargo", 28, 2], ["Dune Folder", "Folding", 11, 4]];
  return {
    "/": () => show("Hire a bike by the hour", "<p>Four depots along the water. Our oldest bike is 11 years old.</p>"),
    "/hire": () => show("Hire charges", `<table><thead><tr><th>Bike</th><th>Per hour</th><th>Per day</th></tr></thead><tbody>
      <tr><td>Hybrid</td><td>${on("hour-rate") ? "£7.50" : "£4.50"}</td><td>£18.00</td></tr>
      <tr><td>Cargo</td><td>£8.00</td><td>${on("day-rate") ? "$32.00" : "£32.00"}</td></tr></tbody></table>
      <p>A deposit of ${on("deposit-sum") ? "£250" : "£50"} is held against every hire.</p>`),
    "/bikes": () => show("Our bikes", `<p><label for="sort">Show</label> <select id="sort"><option>As listed</option><option>Dearest first</option></select></p><ul id="list"></ul>`,
      `const all=${JSON.stringify(fleet)};const draw=()=>{const s=document.getElementById("sort").value;const l=s==="As listed"?all:[...all].sort((a,b)=>${on("dear-order") ? "a[2]-b[2]" : "b[2]-a[2]"});
       document.getElementById("list").innerHTML=l.map((b)=>'<li class="box"><h2>'+b[0]+'</h2><p>'+b[1]+'</p><p>£'+b[2]+' per hour</p>'+(${on("stock") ? `b[0]==="Fen Tourer"` : "false"}?"":'<p>In stock: '+b[3]+'</p>')+'<a href="/bike?n='+all.indexOf(b)+'">Details</a></li>').join("")};document.getElementById("sort").addEventListener("change",draw);draw();`),
    "/bike": (query) => { const b = fleet[Number(query.get("n"))] ?? fleet[0]; return show(b[0], `<dl><dt>Frame size</dt><dd>${on("frame") ? "" : "54 cm"}</dd><dt>Gears</dt><dd>${on("gears") ? "to follow" : "11"}</dd></dl><p>A ${b[1].toLowerCase()} bike, hired by the hour.</p>`); },
    "/depots": () => show("Depots", `<div class="box"><h2>Quay Street</h2><p>${on("quay-hours") ? "Open 07:00 to 19:00 on weekdays" : "Open 08:00 to 18:00 on weekdays"}</p></div><div class="box"><h2>Mill Bridge</h2><p>Open 09:00 to 17:00 on weekdays</p></div>
      <p>${on("helmets") ? "Helmets are not provided with a hire." : "Helmets are provided with every hire."}</p>`),
    "/account": () => show("Open an account", `<form id="f" novalidate><p><label for="post">Postcode</label> <input id="post" name="post"></p><p><label for="tel">Telephone</label> <input id="tel" name="tel"></p><button type="submit">Open account</button></form><p id="m" role="status"></p>`,
      `document.getElementById("f").addEventListener("submit",(e)=>{e.preventDefault();const t=document.getElementById("tel").value.trim();const m=document.getElementById("m");
       if(${on("telephone") ? "false" : "/[a-z]/i.test(t)"}){m.textContent="A telephone number must be digits only.";return}m.textContent="Your account is open.";});`),
  };
}

/* A village school. */
function school(on) {
  const menu = [["/", "Welcome"], ["/terms", "Term dates"], ["/clubs", "Clubs"], ["/fees", "Lunches"]];
  const show = (heading, body, script) => page("Ashcombe School", menu, heading, body, script);
  const clubs = [["Chess", "Tuesday", "Years 3 to 6"], ["Choir", "Thursday", "Years 1 to 6"], ["Gardening", "Tuesday", "Years 4 to 6"], ["Running", "Friday", "Years 3 to 6"]];
  return {
    "/": () => show("A small school on the hill", "<p>One hundred and eighty children, four classes to a year group.</p>"),
    "/terms": () => show("Term dates", `<dl><dt>Autumn term begins</dt><dd>${on("autumn") ? "4 September 2028" : "4 September 2027"}</dd><dt>Autumn term ends</dt><dd>${on("autumn-end") ? "to be agreed" : "17 December 2027"}</dd></dl><p>${on("inset") ? "There are five training days in the year, and the school is open on them." : "There are five training days in the year, and the school is closed on them."}</p>`),
    "/clubs": () => show("Clubs", `<p><label for="day">Day</label> <select id="day"><option>Every day</option><option>Tuesday</option><option>Thursday</option><option>Friday</option></select></p><div id="list"></div>`,
      `const all=${JSON.stringify(clubs)};const draw=()=>{const d=document.getElementById("day").value;document.getElementById("list").innerHTML=all.filter((c)=>d==="Every day"||${on("day-filter") ? `c[1]!==d` : "c[1]===d"}).map((c)=>'<div class="box"><h2>'+c[0]+'</h2><p>'+c[1]+'</p>'+(${on("years") ? `c[0]==="Choir"` : "false"}?"":'<p>'+c[2]+'</p>')+'</div>').join("")};document.getElementById("day").addEventListener("change",draw);draw();`),
    "/fees": () => show("Lunches", `<div class="box"><h2>Hot lunch</h2><p>${on("hot-lunch") ? "£2.80 per week" : "£2.80 per day"}</p></div><div class="box"><h2>Packed lunch</h2><p>Brought from home</p></div><p>${on("free-lunch") ? "Lunches are free for every child in Reception and Year 1." : "Lunches are free for every child in Reception, Year 1 and Year 2."}</p>`),
  };
}

/* A small bank's help pages. */
function bank(on) {
  const menu = [["/", "Home"], ["/limits", "Payment limits"], ["/cards", "Cards"], ["/help", "Help centre"]];
  const show = (heading, body, script) => page("Harrow Mutual", menu, heading, body, script);
  const answers = [["How do I freeze a card?", "Freeze a card in the app under Cards."], ["When does a standing order leave?", "A standing order leaves on the working day you chose."], ["How do I report fraud?", "Ring us at once if you suspect fraud."], ["Can I change my address?", "Change your address in the app under Profile."]];
  return {
    "/": () => show("Banking for members", "<p>A mutual since 1923, owned by its 40,000 members.</p>"),
    "/limits": () => show("Payment limits", `<table><thead><tr><th>Payment</th><th>Daily limit</th></tr></thead><tbody><tr><td>Faster payment</td><td>${on("faster-limit") ? "£2,000" : "£20,000"}</td></tr><tr><td>Standing order</td><td>${on("standing-limit") ? "" : "£5,000"}</td></tr></tbody></table>`),
    "/cards": () => show("Cards", `<div class="box"><h2>Debit card</h2><p>${on("debit-fee") ? "£3 a month" : "No monthly fee"}</p><p>Replacement in ${on("replace") ? "five working days" : "three working days"}</p></div><div class="box"><h2>Credit card</h2><p>£3 a month</p><p>Replacement in three working days</p></div>`),
    "/help": () => show("Help centre", `<p><label for="q">Search the help centre</label> <input id="q" type="search"> <button type="button" id="go">Go</button></p><p id="count"></p><ul id="list"></ul>`,
      `const all=${JSON.stringify(answers)};const draw=(l)=>{document.getElementById("list").innerHTML=l.map((a)=>'<li class="box"><h2>'+a[0]+'</h2><p>'+a[1]+'</p></li>').join("");
       document.getElementById("count").textContent=l.length===0?${on("nothing-found") ? `""` : `"Nothing matched your search."`}:l.length+" answers";};
       const run=()=>{const q=document.getElementById("q").value.trim().toLowerCase();draw(q===""?all:all.filter((a)=>${on("help-search") ? "a[0].toLowerCase().includes(q)||a[0].length>20" : "(a[0]+' '+a[1]).toLowerCase().includes(q)"}))};
       document.getElementById("go").addEventListener("click",run);draw(all);`),
  };
}

const MAKERS = { bikes, school, bank };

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
