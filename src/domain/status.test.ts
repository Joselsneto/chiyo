import { describe, expect, it } from "vitest";
import { buildBoard, sortBoards } from "./status";
import type { PullRequest, Session } from "./types";

const NOW = Date.parse("2027-01-02T12:00:00Z");
const MINUTE = 60_000;
const project = { name: "game", path: "/projects/game" };

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 1,
  title: "feat: new level",
  url: "https://github.com/a/b/pull/1",
  isDraft: false,
  hasConflict: false,
  checks: "green",
  updatedAt: NOW - MINUTE,
  ...over,
});

const session = (over: Partial<Session> = {}): Session => ({
  id: "s1",
  provider: "Claude Code",
  state: "working",
  title: "Create level",
  branch: "level",
  lastActivity: NOW - MINUTE,
  resumeCommand: "claude --resume s1",
  reply: null,
  ...over,
});

const status = (sessions: Session[], prs: PullRequest[]) =>
  buildBoard(project, sessions, prs, null, NOW).status;

describe("project status", () => {
  it("is idle without PRs or sessions", () => {
    expect(status([], [])).toBe("idle");
  });

  it("waits for you when the PR is green", () => {
    expect(status([], [pr()])).toBe("waiting");
  });

  it("reports a problem on red CI, or on a conflict even with green CI", () => {
    expect(status([], [pr({ checks: "red" })])).toBe("problem");
    expect(status([], [pr({ hasConflict: true })])).toBe("problem");
  });

  it("is working while CI runs", () => {
    expect(status([], [pr({ checks: "running" })])).toBe("working");
  });

  it("ignores drafts", () => {
    expect(status([], [pr({ isDraft: true })])).toBe("idle");
  });

  it("what waits for you comes before problems and ongoing work", () => {
    const board = buildBoard(
      project,
      [session({ state: "question" }), session({ id: "s2" })],
      [pr({ checks: "red" })],
      null,
      NOW,
    );
    expect(board.items.map((item) => item.status)).toEqual(["waiting", "problem", "working"]);
  });

  it("forgets sessions older than a day", () => {
    expect(status([session({ state: "question", lastActivity: NOW - 25 * 60 * MINUTE })], [])).toBe(
      "idle",
    );
  });

  it("only the most recent session counts as finished", () => {
    const board = buildBoard(
      project,
      [
        session({ id: "old", state: "finished", lastActivity: NOW - 60 * MINUTE }),
        session({ id: "new", state: "finished", lastActivity: NOW - MINUTE }),
      ],
      [],
      null,
      NOW,
    );
    expect(board.items.map((item) => item.id)).toEqual(["session-new"]);
  });

  it("says which provider each session belongs to", () => {
    const sessions = [session({ state: "question" }), session({ id: "s2", provider: "Codex" })];
    const board = buildBoard(project, sessions, [], null, NOW);
    expect(board.items.map((item) => item.reason)).toEqual([
      "Claude Code needs your answer",
      "Codex working",
    ]);
  });

  it("waits for you when an agent asks for permission", () => {
    const board = buildBoard(project, [session({ state: "permission" })], [], null, NOW);
    expect(board.items).toMatchObject([
      { status: "waiting", reason: "Claude Code asks for permission" },
    ]);
  });

  it("sorts projects by urgency", () => {
    const idle = buildBoard({ name: "a", path: "/a" }, [], [], null, NOW);
    const waiting = buildBoard({ name: "z", path: "/z" }, [], [pr()], null, NOW);
    expect(sortBoards([idle, waiting]).map((board) => board.project.name)).toEqual(["z", "a"]);
  });
});
