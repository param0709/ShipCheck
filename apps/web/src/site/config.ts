/**
 * The repository link is only shown once a real one is configured at build time
 * with VITE_SHIPCHECK_REPO_URL. No placeholder URL is ever rendered.
 */
const configured = import.meta.env["VITE_SHIPCHECK_REPO_URL"];

export const REPO_URL: string | null =
  typeof configured === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(configured)
    ? configured
    : null;

export const CLONE_COMMANDS = (repoUrl: string): readonly string[] => [
  `git clone ${repoUrl}.git`,
  "cd ShipCheck",
  "npm ci",
  "npm run start:local",
];
