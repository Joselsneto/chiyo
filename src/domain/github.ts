import type { Checks, PullRequest } from "./types";

/** Fields requested from `gh pr list --json`. The list in Rust must match this one. */
interface RawPullRequest {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  mergeable: string;
  updatedAt: string;
  statusCheckRollup: RawCheck[] | null;
}

/** GitHub mixes two formats: check runs (status/conclusion) and legacy statuses (state). */
interface RawCheck {
  status?: string;
  conclusion?: string;
  state?: string;
}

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
    updatedAt: Date.parse(pr.updatedAt),
  }));
}

export function summarizeChecks(checks: RawCheck[]): Checks {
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
