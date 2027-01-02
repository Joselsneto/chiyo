import { describe, expect, it } from "vitest";
import { dismiss, parseDismissed } from "./dismissed";
import { buildBoard } from "./status";
import type { Dismissed, PullRequest, Session } from "./types";

const NOW = Date.parse("2027-01-02T12:00:00Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const session = (over: Partial<Session> = {}): Session => ({
  id: "s1",
  provider: "Claude Code",
  state: "finished",
  title: "Create level",
  branch: null,
  cwd: "/projects/game",
  lastActivity: NOW - 5 * MINUTE,
  resumeCommand: "claude --resume s1",
  reply: "unknown",
  transcript: { format: "claude-code", file: "/sessions/s1.jsonl" },
  ...over,
});

const board = (sessions: Session[], dismissed: Dismissed) =>
  buildBoard({ name: "game", path: "/game" }, sessions, [], null, NOW, dismissed);

describe("dismissing a session", () => {
  it.each(["finished", "question"] as const)("takes a %s session off the board", (state) => {
    const seen = session({ state });
    expect(board([seen], {}).status).toBe("waiting");
    expect(board([seen], dismiss({}, seen, NOW))).toMatchObject({
      status: "idle",
      items: [],
      lastActivity: seen.lastActivity,
    });
  });

  it("brings it back on activity newer than what was seen, even from before the click", () => {
    const dismissed = dismiss({}, session(), NOW);
    const active = session({ lastActivity: session().lastActivity + 1 });
    expect(board([active], dismissed).status).toBe("waiting");
  });

  it("does not bring up an earlier finished session in its place", () => {
    const earlier = session({ id: "s0", lastActivity: NOW - 60 * MINUTE });
    expect(board([earlier, session()], dismiss({}, session(), NOW)).items).toEqual([]);
  });

  it("leaves the other sessions alone", () => {
    const question = session({ id: "s2", state: "question" });
    const { items } = board([session(), question], dismiss({}, session(), NOW));
    expect(items.map((item) => item.id)).toEqual(["session-s2"]);
  });

  it("does not accept a PR", () => {
    // @ts-expect-error A PR leaves the board when it is resolved.
    const dismissPullRequest = (pr: PullRequest) => dismiss({}, pr, NOW);
    expect(dismissPullRequest).toBeDefined();
  });

  it("forgets entries that are too old to be on the board", () => {
    const before = { old: NOW - DAY, recent: NOW - DAY + 1 };
    expect(dismiss(before, session(), NOW)).toEqual({
      recent: before.recent,
      s1: session().lastActivity,
    });
  });
});

describe("the saved record", () => {
  it("survives being saved and read", () => {
    const dismissed = dismiss({}, session(), NOW);
    expect(parseDismissed(JSON.stringify(dismissed))).toEqual(dismissed);
  });

  it.each([null, "", "{broken", "null", "[1]", '"text"', '{"s1":"text"}'])(
    "does not break the board when it is %j",
    (text) => {
      const dismissed = parseDismissed(text);
      expect(board([session()], dismissed).status).toBe("waiting");
      expect(dismiss(dismissed, session(), NOW)).toEqual({ s1: session().lastActivity });
    },
  );
});
