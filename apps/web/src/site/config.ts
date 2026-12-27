/**
 * Where this code actually lives, and the branch the install commands check
 * out. Vercel builds from a clean checkout and does not read the repository's
 * .env files, so these are plain tracked values rather than build-time
 * settings; VITE_SHIPCHECK_REPO_URL and VITE_SHIPCHECK_REPO_BRANCH still
 * override them, and an override that is not a real GitHub address is
 * ignored rather than rendered.
 */
const DEFAULT_REPO_URL = "https://github.com/param0709/ShipCheck";

/** Remove once the tested code is on the default branch. */
const DEFAULT_REPO_BRANCH = "build/mvp";

const configured = import.meta.env["VITE_SHIPCHECK_REPO_URL"] ?? DEFAULT_REPO_URL;

export const REPO_URL: string | null =
  typeof configured === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(configured)
    ? configured
    : null;

/**
 * The branch to check out, while the tested code lives on one. Unset once it
 * is the default branch, and the extra line disappears.
 */
const branch = import.meta.env["VITE_SHIPCHECK_REPO_BRANCH"] ?? DEFAULT_REPO_BRANCH;

export const REPO_BRANCH: string | null =
  typeof branch === "string" && /^[\w./-]+$/.test(branch) ? branch : null;

export const CLONE_COMMANDS = (repoUrl: string, onBranch = REPO_BRANCH): readonly string[] => [
  `git clone ${repoUrl}.git`,
  "cd ShipCheck",
  ...(onBranch === null ? [] : [`git checkout ${onBranch}`]),
  "npm ci",
  "npm run start:local",
];
