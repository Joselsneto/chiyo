import { describe, expect, it } from "vitest";
import { parsePullRequests, summarizeChecks } from "./github";

describe("GitHub checks", () => {
  it("having no checks is not the same as green", () => {
    expect(summarizeChecks([])).toBe("none");
  });

  it("understands check runs and legacy statuses", () => {
    expect(
      summarizeChecks([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "SUCCESS" }]),
    ).toBe("green");
    expect(summarizeChecks([{ status: "IN_PROGRESS", conclusion: "" }])).toBe("running");
    expect(summarizeChecks([{ state: "PENDING" }])).toBe("running");
  });

  it("a failure outranks what is still running", () => {
    expect(
      summarizeChecks([{ status: "QUEUED" }, { status: "COMPLETED", conclusion: "FAILURE" }]),
    ).toBe("red");
  });

  it("a skipped check does not count as a failure", () => {
    expect(summarizeChecks([{ status: "COMPLETED", conclusion: "SKIPPED" }])).toBe("green");
  });
});

const parse = (over: object) =>
  parsePullRequests(
    JSON.stringify([
      {
        number: 7,
        title: "fix: login",
        url: "https://github.com/a/b/pull/7",
        isDraft: false,
        mergeable: "CONFLICTING",
        updatedAt: "2027-01-02T12:00:00Z",
        baseRefOid: "523469f",
        headRefOid: "0514bb7",
        changedFiles: 3,
        additions: 20,
        deletions: 10,
        labels: [],
        statusCheckRollup: null,
        ...over,
      },
    ]),
  )[0];

it("converts the gh response", () => {
  expect(parse({})).toMatchObject({
    number: 7,
    hasConflict: true,
    checks: "none",
    commit: "0514bb7",
    base: "523469f",
    changedFiles: 3,
    additions: 20,
    deletions: 10,
  });
});

describe("verification", () => {
  const labels = [{ name: "verified" }];
  const ci = { __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" };
  const status = { __typename: "StatusContext", context: "verified", state: "SUCCESS" };

  it("is verified with the label and the status on the latest commit", () => {
    expect(parse({ labels, statusCheckRollup: [ci, status] })?.verification).toBe("verified");
  });

  it("is not verified without the label, even with green CI", () => {
    expect(parse({ statusCheckRollup: [ci] })?.verification).toBe("none");
    expect(parse({ statusCheckRollup: [ci, status] })?.verification).toBe("none");
  });

  it("expires when a new commit leaves the status behind", () => {
    expect(parse({ labels, statusCheckRollup: [ci] })?.verification).toBe("expired");
    expect(parse({ labels })?.verification).toBe("expired");
  });

  it("does not count as CI", () => {
    expect(parse({ labels, statusCheckRollup: [status] })?.checks).toBe("none");
    const running = { status: "IN_PROGRESS" };
    expect(parse({ labels, statusCheckRollup: [running, status] })?.checks).toBe("running");
  });
});
