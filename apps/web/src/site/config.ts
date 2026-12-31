/**
 * Where this code lives. Vercel builds from a clean checkout and does not read
 * the repository's .env files, so this is a plain tracked value;
 * VITE_SHIPCHECK_REPO_URL still overrides it, and an override that is not a
 * real GitHub address is ignored rather than rendered.
 */
const DEFAULT_REPO_URL = "https://github.com/param0709/ShipCheck";

const configured = import.meta.env["VITE_SHIPCHECK_REPO_URL"] ?? DEFAULT_REPO_URL;

export const REPO_URL: string | null =
  typeof configured === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(configured)
    ? configured
    : null;
