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

it("converts the gh response", () => {
  const [pr] = parsePullRequests(
    JSON.stringify([
      {
        number: 7,
        title: "fix: login",
        url: "https://github.com/a/b/pull/7",
        isDraft: false,
        mergeable: "CONFLICTING",
        updatedAt: "2027-01-02T12:00:00Z",
        statusCheckRollup: null,
      },
    ]),
  );
  expect(pr).toMatchObject({ number: 7, hasConflict: true, checks: "none" });
});
