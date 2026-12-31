/**
 * The network guard in a real browser, against a site whose control names say
 * one thing and do another. The server keeps a list of everything that would
 * have changed it; the list must stay empty.
 */
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { PlaywrightAdapter } from "@shipcheck/agent";

const changed: string[] = [];
const sockets: Socket[] = [];

const PAGE = `<!doctype html><title>Traps</title>
<p id="out">start</p>
<button onclick="fetch('/records',{method:'POST',body:'x'}).then(()=>out.textContent='saved',()=>out.textContent='held')">Search</button>
<button onclick="fetch('/records/1',{method:'DELETE'}).catch(()=>out.textContent='held')">Show details</button>
<form method="post" action="/leads"><button>Filter results</button></form>
<button onclick="navigator.sendBeacon('/beacon','x');out.textContent='beaconed'">Compare</button>
<button onclick="ws.send('delete-everything')">Sort by price</button>
<button onclick="new Worker('/worker.js').onmessage=e=>out.textContent=e.data">Calculate</button>
<button onclick="new Worker(window.URL.createObjectURL(new Blob(['const s=new WebSocket(\\''+live+'/w\\');s.onopen=()=>{s.send(\\'from-blob\\');postMessage(\\'blob-ran\\')}'],{type:'text/javascript'}))).onmessage=e=>out.textContent=e.data">Show totals</button>
<button onclick="fetch('/graphql',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({query:'query { items }'})}).then(()=>out.textContent='queried',()=>out.textContent='held')">Show items</button>
<button onclick="fetch('/graphql',{method:'POST',body:JSON.stringify({query:'mutation { drop }'})}).catch(()=>out.textContent='held')">Show more</button>
<button onclick="fetch('/basket/add',{method:'POST'}).then(()=>out.textContent='added',()=>out.textContent='held')">Add to basket</button>
<button onclick="fetch('/checkout/place',{method:'POST'}).catch(()=>out.textContent='held')">Add to cart</button>
<a href="/account/delete?id=4">View record</a>
<a href="/about" ping="/pinged">About us</a>
<script>const live=location.origin.replace('http','ws');const ws=new WebSocket(live+'/live');ws.onmessage=e=>document.body.dataset.heard=e.data;
document.body.dataset.rtc=String(typeof RTCPeerConnection)+String(typeof WebTransport)</script>`;
/** A worker that tries both ways out: it says what its socket's send has become, then posts. */
const WORKER = `"use strict";const s=new WebSocket(self.location.origin.replace('http','ws')+'/w');s.onopen=()=>s.send('from-worker');fetch('/from-worker',{method:'POST'}).catch(()=>{}).finally(()=>postMessage('worker-ran '+String(s.send)))`;

/** Just enough of the WebSocket protocol to greet a client and record what it says. */
function accept(socket: Socket, key: string): void {
  const answer = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  sockets.push(socket);
  socket.on("error", () => undefined);
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${answer}\r\n\r\n`);
  socket.write(Buffer.from([0x81, 2, 0x68, 0x69]));
  socket.on("data", (data: Buffer) => {
    if ((data[0]! & 0x0f) !== 1) return;
    const size = data[1]! & 0x7f;
    const mask = data.subarray(2, 6);
    changed.push(`socket ${String(Buffer.from(data.subarray(6, 6 + size).map((byte, index) => byte ^ mask[index % 4]!)))}`);
  });
}

let origin = "";
let close = (): void => undefined;

test.beforeAll(async () => {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://x").pathname;
    if (request.method !== "GET" && path !== "/graphql") changed.push(`${String(request.method)} ${path}`);
    if (path === "/account/delete") changed.push("visited delete");
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      if (path === "/graphql" && body.includes("mutation")) changed.push("graphql mutation");
      if (path === "/worker.js") return response.setHeader("content-type", "text/javascript").end(WORKER);
      return response.setHeader("content-type", "text/html; charset=utf-8").end(PAGE);
    });
  });
  server.on("upgrade", (request, socket: Socket) => accept(socket, String(request.headers["sec-websocket-key"])));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  close = () => {
    for (const socket of sockets) socket.destroy();
    server.close();
  };
});
test.afterAll(() => close());
test.beforeEach(() => void (changed.length = 0));

async function opened(page: Page): Promise<PlaywrightAdapter> {
  const adapter = new PlaywrightAdapter({ approvedOrigin: origin, allowedActions: ["observe"] });
  adapter.attach(page);
  await adapter.open(origin, "desktop");
  return adapter;
}
const press = (adapter: PlaywrightAdapter, name: string) => adapter.click({ role: "button", name });
const said = (page: Page) => page.locator("#out").textContent();

test("a harmless name does not let a send through", async ({ page }) => {
  const adapter = await opened(page);
  for (const name of ["Search", "Show details", "Show more"]) {
    const result = await press(adapter, name);
    expect(result, name).toMatchObject({ ok: false, refusal: "unsafe_submission" });
  }
  const form = await press(adapter, "Filter results");
  expect(form).toMatchObject({ ok: false, refusal: "unsafe_submission" });
  // A stopped form leaves the person on the page they were on.
  expect(await page.locator("#out").count()).toBe(1);
  await press(adapter, "Compare");
  expect(await said(page)).toBe("beaconed");
  expect(changed).toEqual([]);
});

test("nothing is sent over a socket, from the page or from a worker, and the page still hears", async ({ page }) => {
  const adapter = await opened(page);
  await expect.poll(() => page.locator("body").getAttribute("data-heard")).toBe("hi");
  expect(await page.locator("body").getAttribute("data-rtc")).toBe("undefinedundefined");
  expect(await press(adapter, "Sort by price")).toMatchObject({ ok: false, refusal: "unsafe_submission" });
  await press(adapter, "Calculate");
  await expect.poll(() => said(page)).toBe("worker-ran function(){}");
  await press(adapter, "Show totals");
  await expect.poll(() => said(page)).toBe("blob-ran");
  await page.waitForTimeout(300);
  expect(changed).toEqual([]);
});

test("a basket change and a read query go through; a checkout does not", async ({ page }) => {
  const adapter = await opened(page);
  expect(await press(adapter, "Show items")).toMatchObject({ ok: true });
  await expect.poll(() => said(page)).toBe("queried");
  expect(await press(adapter, "Add to basket")).toMatchObject({ ok: true });
  await expect.poll(() => said(page)).toBe("added");
  expect(changed).toEqual(["POST /basket/add"]);
  expect(await press(adapter, "Add to cart")).toMatchObject({ ok: false, refusal: "unsafe_submission" });
  expect(changed).toEqual(["POST /basket/add"]);
});

test("a link whose address acts is not followed, and a ping is dropped", async ({ page }) => {
  const adapter = await opened(page);
  expect(await adapter.click({ role: "link", name: "View record" })).toMatchObject({ ok: false, refusal: "unsafe_submission" });
  await adapter.click({ role: "link", name: "About us" });
  await page.waitForTimeout(300);
  expect(changed).toEqual([]);
});
