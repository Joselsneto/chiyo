import { describe, expect, it } from "vitest";
import { buildBoard, sortBoards, waitingItems } from "./status";
import type { Run, Step } from "./factory";
import { drawn } from "./factory-drawing";
import { newRun } from "./factory-run";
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
  verification: "none",
  commit: "0514bb7",
  base: "523469f",
  changedFiles: 3,
  additions: 20,
  deletions: 10,
  updatedAt: NOW - MINUTE,
  ...over,
});

const session = (over: Partial<Session> = {}): Session => ({
  id: "s1",
  provider: "Claude Code",
  state: "working",
  title: "Create level",
  branch: "level",
  cwd: "/projects/game",
  lastActivity: NOW - MINUTE,
  resumeCommand: "claude --resume s1",
  reply: "unknown",
  transcript: { format: "claude-code", file: "/sessions/s1.jsonl" },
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

  it.each([
    ["verified", "Verified, CI green, needs your review"],
    ["expired", "CI green, but its latest commit was not verified"],
    ["none", "CI green, needs your review"],
  ] as const)("says when a PR's verification is %s", (verification, reason) => {
    const board = buildBoard(project, [], [pr({ verification })], null, NOW);
    expect(board.items).toMatchObject([{ status: "waiting", reason }]);
  });

  it("a verified PR with red CI is still a problem", () => {
    expect(status([], [pr({ verification: "verified", checks: "red" })])).toBe("problem");
  });

  it("lists verified PRs first, then what has waited the longest", () => {
    const at = (number: number, minutes: number, over: Partial<PullRequest> = {}) =>
      pr({ number, updatedAt: NOW - minutes * MINUTE, ...over });
    const boards = [
      buildBoard(project, [session()], [at(1, 9), at(2, 60, { verification: "expired" })], null, NOW),
      buildBoard(
        { name: "site", path: "/site" },
        [session({ state: "question", lastActivity: NOW - 30 * MINUTE })],
        [at(3, 1, { verification: "verified" }), at(4, 5, { verification: "verified" })],
        null,
        NOW,
      ),
    ];
    expect(waitingItems(boards).map(({ item }) => item.id)).toEqual([
      "pr-4",
      "pr-3",
      "pr-2",
      "session-s1",
      "pr-1",
    ]);
  });

  it("sorts projects by urgency", () => {
    const idle = buildBoard({ name: "a", path: "/a" }, [], [], null, NOW);
    const waiting = buildBoard({ name: "z", path: "/z" }, [], [pr()], null, NOW);
    expect(sortBoards([idle, waiting]).map((board) => board.project.name)).toEqual(["z", "a"]);
  });
});

describe("a factory's run on the board", () => {
  const steps = (...states: [Step["state"], string | null, Partial<Step>?][]) => {
    const base = newRun({ id: "run", path: "/projects/game" }, "Add music\nnow", drawn("A>B"), undefined, 0);
    const [first] = base.steps;
    return states.map(([state, sessionId, over], index) => ({
      ...base,
      steps: [{ ...first!, id: `${index}`, state, sessionId, endedAt: index, ...over }],
    }));
  };
  const runOf = (...states: Parameters<typeof steps>): Run => {
    const runs = steps(...states);
    return { ...runs[0]!, steps: runs.flatMap((run) => run.steps) };
  };
  const board = (sessions: Session[], ...runs: Run[]) =>
    buildBoard(project, sessions, [], null, NOW, {}, runs);

  it.each([
    ["approval", "Its result needs your approval"],
    ["choice", "Choose where its result goes"],
    ["failed", "Could not finish: Not trusted"],
  ] as const)("a step in %s waits for the person, once", (state, reason) => {
    const run = runOf([state, "s1", { error: "Not trusted" }]);
    const { items } = board([session({ state: "finished" })], run);
    expect(items).toMatchObject([
      { status: "waiting", title: "A: Add music now", reason, action: { kind: "factory", stepId: "0" } },
    ]);
  });

  it("an agent that did not start at the ceiling did not fail", () => {
    const { items } = board([], runOf(["failed", null, { atCeiling: true }]));
    expect(items).toMatchObject([{ status: "waiting", reason: "Asks if this run should go on" }]);
  });

  it("sessions whose result moved on stay quiet, and the others do not", () => {
    const run = runOf(["done", "s1"], ["working", "s2"]);
    const own = session({ id: "mine", state: "finished", lastActivity: NOW - 9 * MINUTE });
    const sessions = [session({ id: "s1-whole", state: "finished" }), session({ id: "s2" }), own];
    expect(board(sessions, run).items.map(({ id }) => id)).toEqual(["session-mine", "session-s2"]);
  });

  it("still says that an agent in the middle of a run has a question", () => {
    const { items } = board([session({ state: "question" })], runOf(["working", "s1"]));
    expect(items).toMatchObject([{ id: "session-s1", status: "waiting", title: "A: Add music now" }]);
  });

  it("a usage limit is not for the person to solve, until the run does not know when it ends", () => {
    const limit = { text: "You've hit your limit", endsAt: NOW };
    const sessions = [session({ state: "question", limit })];
    const paused = board(sessions, runOf(["paused", "s1", { resumesAt: NOW }]));
    expect(paused.items).toMatchObject([{ id: "step-0", status: "working" }]);
    expect(paused.items[0]?.reason).toMatch(/^Paused by the usage limit until .*\d\d:\d\d$/);
    expect(board(sessions, runOf(["working", "s1"])).status).toBe("waiting");
  });

  it.each(["starting", "working"] as const)("does not call the person when an agent goes on: %s", (state) => {
    const limit = { text: "You've hit your limit", endsAt: NOW };
    const run = runOf([state, "s1", { startedAt: NOW - 1000 }]);
    const { items, sessions } = board([session({ state: "question", limit })], run);
    expect(items).toMatchObject([{ status: "working", reason: "Claude Code working" }]);
    expect(sessions).toMatchObject([{ state: "working" }]);
  });

  it("is working while a session does not show up yet", () => {
    expect(board([], runOf(["starting", null])).status).toBe("working");
    expect(board([], runOf(["working", "s1"])).status).toBe("working");
  });

  it("says that a run got to its end even while another session of the project is more recent", () => {
    const run = { ...runOf(["done", "s1"]), endedAt: NOW };
    const other = session({ id: "mine", lastActivity: NOW });
    const last = session({ id: "s1", state: "finished" });
    expect(board([other, last], run).items.map(({ id }) => id)).toEqual(["session-s1", "session-mine"]);
  });

  it("shows the last result when the run ends, unless the person stopped it", () => {
    const sessions = ["s1", "s2"].map((id) => session({ id, state: "finished" }));
    const run = { ...runOf(["done", "s1"], ["done", "s2"]), endedAt: NOW };
    expect(board(sessions, run).items.map(({ id }) => id)).toEqual(["session-s2"]);
    expect(board(sessions, { ...run, stopped: true }).items).toEqual([]);
  });

  it("shows the result of each task that the backlog followed with another", () => {
    const sessions = ["s1", "s2", "s3"].map((id) => session({ id, state: "finished" }));
    const [third, second, first] = steps(["done", "s3"], ["done", "s2"], ["done", "s1"]).map(
      (run) => ({ ...run, endedAt: NOW }),
    );
    const ids = (...runs: Run[]) => board(sessions, ...runs).items.map(({ id }) => id).sort();
    const followsOn = true;
    expect(ids({ ...third!, followsOn }, { ...second!, followsOn }, first!)).toEqual([
      "session-s1",
      "session-s2",
      "session-s3",
    ]);
    // To start the last one, the person was there.
    expect(ids(third!, { ...second!, followsOn }, first!)).toHaveLength(2);
  });

  it("stopping the session of a step, which writes to its file, is not news", () => {
    const one = session({ id: "s1", state: "finished", isIdle: true });
    const stopped = { ...one, isIdle: false, lastActivity: NOW };
    const last = session({ id: "s2", state: "finished" });
    const going = runOf(["done", "s1"], ["working", "s2"]);
    for (const run of [going, { ...going, endedAt: NOW }]) {
      expect(board([stopped, last], run).items).toEqual(board([one, last], run).items);
    }
  });
});
