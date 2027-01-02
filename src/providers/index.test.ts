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
