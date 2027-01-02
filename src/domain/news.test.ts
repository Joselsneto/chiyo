import { describe, expect, it } from "vitest";
import { newlyWaiting, notificationFor } from "./news";
import { buildBoard } from "./status";
import type { ProjectBoard, PullRequest, Session } from "./types";

const NOW = Date.parse("2027-01-02T12:00:00Z");

const pr = (over: Partial<PullRequest> = {}): PullRequest => ({
  number: 1,
  title: "feat: new level",
  url: "https://github.com/a/b/pull/1",
  isDraft: false,
  hasConflict: false,
  checks: "green",
  verification: "none",
  commit: "0514bb7",
  base: "523469f",
  changedFiles: 3,
  additions: 20,
  deletions: 10,
  updatedAt: NOW,
  ...over,
});

const session = (over: Partial<Session> = {}): Session => ({
  id: "s1",
  provider: "Claude Code",
  state: "question",
  title: "Create level",
  branch: null,
  cwd: "/projects/game",
  lastActivity: NOW,
  resumeCommand: "claude --resume s1",
  reply: "unknown",
  transcript: { format: "claude-code", file: "/sessions/s1.jsonl" },
  ...over,
});

const board = (sessions: Session[], prs: PullRequest[] | null = [], name = "game"): ProjectBoard =>
  buildBoard({ name, path: `/${name}` }, sessions, prs, null, NOW);

const news = (before: ProjectBoard[], after: ProjectBoard[]) =>
  newlyWaiting(before, after).map(({ item }) => item.id);

describe("what is new between two reads", () => {
  it("is what was not waiting before", () => {
    const before = [board([session({ state: "working" })], [pr({ checks: "running" })])];
    expect(news(before, [board([session()], [pr()])]).sort()).toEqual(["pr-1", "session-s1"]);
    expect(news([board([])], [board([session()])])).toEqual(["session-s1"]);
  });

  it("does not repeat on the next read, even if the reason changes", () => {
    const waiting = [board([session()], [pr()])];
    expect(news(waiting, waiting)).toEqual([]);
    expect(news(waiting, [board([session({ state: "permission" })], [pr()])])).toEqual([]);
  });

  it("is new again after it stopped waiting", () => {
    const working = [board([session({ state: "working" })])];
    expect(news([board([session()])], working)).toEqual([]);
    expect(news(working, [board([session()])])).toEqual(["session-s1"]);
  });

  it("is nothing when the app opens or a project is added", () => {
    expect(news([], [board([session()], [pr()])])).toEqual([]);
    const game = board([]);
    expect(news([game], [game, board([session()], [pr()], "site")])).toEqual([]);
  });

  it("is not the PRs GitHub could not list when the app opened", () => {
    expect(news([board([], null)], [board([session()], [pr()])])).toEqual(["session-s1"]);
  });

  it("does not mix projects with the same PR number", () => {
    const before = [board([], [pr()]), board([], [], "site")];
    const after = [board([], [pr()]), board([], [pr()], "site")];
    expect(newlyWaiting(before, after).map(({ project }) => project.name)).toEqual(["site"]);
  });
});

describe("the notification", () => {
  it("is none without news", () => {
    expect(notificationFor([])).toBeNull();
  });

  it("names a single item", () => {
    expect(notificationFor(newlyWaiting([board([])], [board([session()])]))).toEqual({
      title: "game",
      body: "Create level\nClaude Code needs your answer",
    });
  });

  it("is a single one for several items", () => {
    const before = [board([]), board([], [], "site")];
    const after = [board([session()], [pr()]), board([session()], [], "site")];
    expect(notificationFor(newlyWaiting(before, after))).toMatchObject({
      title: "3 new items waiting for you",
    });
  });
});
