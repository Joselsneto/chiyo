import { expect, it } from "vitest";
import { groupSessions } from "./history";
import type { Session, SessionState } from "./types";

const NOW = Date.parse("2027-01-02T12:00:00Z");
const HOUR = 60 * 60_000;

const session = (id: string, state: SessionState, hoursAgo: number): Session => ({
  id,
  provider: "Claude Code",
  state,
  title: id,
  branch: null,
  cwd: "/projects/game",
  lastActivity: NOW - hoursAgo * HOUR,
  resumeCommand: `claude --resume ${id}`,
  reply: "unknown",
  transcript: { format: "claude-code", file: "/sessions/s1.jsonl" },
});

function ids(current: Session[], past: Session[] = []) {
  const { running, before } = groupSessions(current, past, NOW);
  return { running: running.map(({ id }) => id), before: before.map(({ id }) => id) };
}

it("separates what is running from what ran before, most recent first", () => {
  const current = [
    session("stalled", "stalled", 4),
    session("question", "question", 3),
    session("finished", "finished", 2),
    session("working", "working", 1),
    session("permission", "permission", 2),
  ];
  const past = [session("month", "finished", 30 * 24), session("week", "finished", 7 * 24)];
  expect(ids(current, past)).toEqual({
    running: ["working", "permission", "question"],
    before: ["finished", "stalled", "week", "month"],
  });
});

it("a question left behind for more than a day is not running", () => {
  const sessions = [session("new", "question", 23), session("old", "question", 25)];
  expect(ids(sessions)).toEqual({ running: ["new"], before: ["old"] });
});

it("a session in both readings appears once, as in the most recent one", () => {
  const past = [session("same", "working", 2)];
  expect(ids([session("same", "finished", 1)], past)).toEqual({ running: [], before: ["same"] });
});
