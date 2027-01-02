import { expect, it, vi } from "vitest";
import { parseLiveSessions, parseSession, readSession, type RawSession } from ".";

const raw = (provider: RawSession["provider"], line: object): RawSession => ({
  provider,
  id: "same",
  cwd: "/projects/game",
  cwdExists: true,
  file: "/sessions/same.jsonl",
  modifiedMs: 0,
  subagentModifiedMs: null,
  lines: [JSON.stringify(line)],
});
const claude = raw("claude-code", { type: "user", message: { content: "Fix login" } });
const codex = raw("codex", { type: "event_msg", payload: { type: "task_started" } });

it("sends each session to its provider, without mixing up equal ids", () => {
  const sessions = [claude, codex].map((session) => parseSession(session, 0, null));
  expect(sessions).toMatchObject([
    { id: "claude-code-same", provider: "Claude Code" },
    { id: "codex-same", provider: "Codex" },
  ]);
});

it("a session that breaks its provider is left out instead of hiding the others", () => {
  const broken = { type: "user", message: { content: [{ type: "text", text: 5 }] } };
  expect(parseSession(raw("claude-code", broken), 0, null)).toBeNull();
});

it("offers an answer only for the provider that takes it", () => {
  const live = parseLiveSessions("[]");
  const sessions = [claude, codex].map((session) => parseSession(session, 1e12, live));
  expect(sessions.map((session) => session?.reply)).toEqual([
    { id: "same", cwd: "/projects/game" },
    "unsupported",
  ]);
});

it("reads further back only when metadata hides every message", async () => {
  const metadata = { type: "attachment", attachment: { type: "prompt_snapshot" } };
  const hidden = raw("claude-code", metadata);
  const readFurther = vi.fn(async () => [...claude.lines, ...hidden.lines]);
  const read = (session: RawSession) => readSession(session, 0, null, readFurther);

  expect(await read(claude)).toMatchObject({ title: "Fix login" });
  expect(readFurther).not.toHaveBeenCalled();

  expect(await read(hidden)).toMatchObject({ title: "Fix login", state: "working" });
  expect(readFurther).toHaveBeenCalledExactlyOnceWith("/sessions/same.jsonl");

  readFurther.mockRejectedValueOnce(new Error("the file is gone"));
  expect(await read(hidden)).toBeNull();
});

it("is idle only if it ended its turn in the background, in no window", () => {
  const ended = { type: "assistant", message: { content: [{ type: "text", text: "Done" }] } };
  const done = raw("claude-code", ended);
  const isIdle = (session: RawSession, ...agents: object[]) => {
    const running = agents.map((agent) => ({ sessionId: "same", status: "idle", ...agent }));
    return parseSession(session, 1e12, parseLiveSessions(JSON.stringify(running)))?.isIdle;
  };
  const background = { kind: "background", state: "done" };
  expect(isIdle(done, background)).toBe(true);
  // Its process already ended, or nobody knows.
  expect(isIdle(done)).toBe(false);
  expect(parseSession(done, 1e12, null)?.isIdle).toBe(false);
  expect(isIdle(done, { kind: "interactive" })).toBe(false);
  expect(isIdle(done, background, { kind: "interactive" })).toBe(false);
  // As 2.1.358 says it when a command it started is still running.
  expect(isIdle(done, { ...background, status: "busy" })).toBe(false);
  expect(isIdle(done, { ...background, state: "blocked" })).toBe(false);
  expect(isIdle({ ...done, subagentModifiedMs: 1e12 - 1000 }, background)).toBe(false);
  const ofCodex = raw("codex", { type: "event_msg", payload: { type: "task_complete" } });
  expect(parseSession(ofCodex, 1e12, null)?.state).toBe("finished");
  expect(isIdle(ofCodex, background)).toBe(false);
});
