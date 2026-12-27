/**
 * The repository link is only shown once a real one is configured at build time
 * with VITE_SHIPCHECK_REPO_URL. No placeholder URL is ever rendered.
 */
const configured = import.meta.env["VITE_SHIPCHECK_REPO_URL"];

export const REPO_URL: string | null =
  typeof configured === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(configured)
    ? configured
    : null;

/**
 * The branch to check out, while the tested code lives on one. Unset once it
 * is the default branch, and the extra line disappears.
 */
const branch = import.meta.env["VITE_SHIPCHECK_REPO_BRANCH"];

export const REPO_BRANCH: string | null =
  typeof branch === "string" && /^[\w./-]+$/.test(branch) ? branch : null;

export const CLONE_COMMANDS = (repoUrl: string, onBranch = REPO_BRANCH): readonly string[] => [
  `git clone ${repoUrl}.git`,
  "cd ShipCheck",
  ...(onBranch === null ? [] : [`git checkout ${onBranch}`]),
  "npm ci",
  "npm run start:local",
];
