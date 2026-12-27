export type SiteUrl = { ok: true; url: string } | { ok: false; remedy: string };

const LOOPBACK_START = /^(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/i;

/** Reads what a person typed as an address a browser can open, or says what is wrong. */
export function readSiteUrl(typed: string): SiteUrl {
  const text = typed.trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  const candidate = hasScheme ? text : `${LOOPBACK_START.test(text) ? "http" : "https"}://${text}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, remedy: "That is not a website address. Use something like https://shop.example.com." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, remedy: "Only http and https addresses can be tested." };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, remedy: "Remove the user name and password from the address. ShipCheck never signs in." };
  }
  const local = url.hostname === "localhost" || url.hostname.startsWith("[");
  if (!local && !url.hostname.includes(".")) {
    return { ok: false, remedy: "That is not a website address. Use something like https://shop.example.com." };
  }
  return { ok: true, url: url.toString() };
}
