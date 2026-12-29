/**
 * How this page talks to the hosted service.
 *
 * One place for the two things every write needs: the CSRF token the service
 * set beside the session cookie, and the headers that carry it. The session
 * itself is an HttpOnly cookie this script cannot read, which is the point —
 * no credential of any kind is held in JavaScript, storage or the bundle.
 */

export const CSRF_COOKIE_NAME = "shipcheck_csrf";
export const CSRF_HEADER_NAME = "x-shipcheck-csrf";

export function csrfToken(): string {
  const cookie = globalThis.document?.cookie ?? "";
  for (const part of cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === CSRF_COOKIE_NAME) return decodeURIComponent(rest.join("="));
  }
  return "";
}

/** Headers for a write: JSON, and the CSRF token the service will check. */
export function writeHeaders(): Record<string, string> {
  return { "content-type": "application/json", [CSRF_HEADER_NAME]: csrfToken() };
}
