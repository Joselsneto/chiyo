import type { Checks, PullRequest, Verification } from "./types";

/** Fields requested from `gh pr list --json`. The list in Rust must match this one. */
interface RawPullRequest {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  mergeable: string;
  updatedAt: string;
  baseRefOid: string;
  headRefOid: string;
  changedFiles: number;
  additions: number;
  deletions: number;
  labels: { name: string }[];
  /** Only has the checks of the PR's latest commit. */
  statusCheckRollup: RawCheck[] | null;
}

/** GitHub mixes two formats: check runs (status/conclusion) and legacy statuses (state). */
interface RawCheck {
  status?: string;
  conclusion?: string;
  state?: string;
  context?: string;
}

/** Name of both the label and the commit status that `scripts/verified.sh` adds. */
const VERIFIED = "verified";

const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export function parsePullRequests(json: string): PullRequest[] {
  const raw = JSON.parse(json) as RawPullRequest[];
  return raw.map((pr) => ({
    number: pr.number,
    title: pr.title,
    url: pr.url,
    isDraft: pr.isDraft,
    hasConflict: pr.mergeable === "CONFLICTING",
    checks: summarizeChecks(pr.statusCheckRollup ?? []),
    verification: verificationOf(pr),
    commit: pr.headRefOid,
    base: pr.baseRefOid,
    changedFiles: pr.changedFiles,
    additions: pr.additions,
    deletions: pr.deletions,
    updatedAt: Date.parse(pr.updatedAt),
  }));
}

/**
 * A label belongs to the PR and survives new commits. A commit status does not, so it is what
 * tells whether the verification still holds.
 */
function verificationOf({ labels, statusCheckRollup }: RawPullRequest): Verification {
  if (!labels.some((label) => label.name === VERIFIED)) return "none";
  const holds = statusCheckRollup?.some(
    (check) => check.context === VERIFIED && check.state === "SUCCESS",
  );
  return holds ? "verified" : "expired";
}

export function summarizeChecks(all: RawCheck[]): Checks {
  // A verification is not CI: on its own it must not make the PR look green.
  const checks = all.filter((check) => check.context !== VERIFIED);
  if (checks.length === 0) return "none";
  const results = checks.map(checkResult);
  if (results.includes("red")) return "red";
  if (results.includes("running")) return "running";
  return "green";
}

function checkResult(check: RawCheck): Exclude<Checks, "none"> {
  if (check.state) {
    if (check.state === "PENDING" || check.state === "EXPECTED") return "running";
    return PASSED.has(check.state) ? "green" : "red";
  }
  if (check.status !== "COMPLETED") return "running";
  return PASSED.has(check.conclusion ?? "") ? "green" : "red";
}
