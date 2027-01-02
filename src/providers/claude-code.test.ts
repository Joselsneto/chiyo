import { describe, expect, it } from "vitest";
import { parseSession } from "./claude-code";
import { STALLED_AFTER_MS, type RawSession } from "./shared";

const NOW = Date.parse("2027-01-02T12:00:00Z");

const line = (type: string, content: unknown, extra: object = {}) =>
  JSON.stringify({ type, gitBranch: "level", message: { role: type, content }, ...extra });
const prompt = (text: string) => line("user", text);
const reply = (text: string) => line("assistant", [{ type: "text", text }]);
const call = (id: string, name: string) =>
  line("assistant", [{ type: "tool_use", id, name, input: {} }]);
const result = (id: string) =>
  line("user", [{ type: "tool_result", tool_use_id: id, content: "ok" }]);

const raw = (lines: string[], over: Partial<RawSession> = {}): RawSession => ({
  provider: "claude-code",
  id: "abc",
  cwd: "/projects/game",
  modifiedMs: NOW - 1000,
  subagentModifiedMs: null,
  lines,
  ...over,
});

const state = (lines: string[], over?: Partial<RawSession>) =>
  parseSession(raw(lines, over), NOW)?.state;

describe("session state", () => {
  it("is finished when the last reply calls no tool", () => {
    expect(state([prompt("hi"), reply("done")])).toBe("finished");
  });

  it("is working while a tool runs", () => {
    expect(state([prompt("hi"), call("t1", "Bash")])).toBe("working");
  });

  it("is working right after a tool result", () => {
    expect(state([prompt("hi"), call("t1", "Bash"), result("t1")])).toBe("working");
  });

  it("becomes stalled after a long silence mid-task", () => {
    expect(
      state([prompt("hi"), call("t1", "Bash")], { modifiedMs: NOW - STALLED_AFTER_MS }),
    ).toBe("stalled");
  });

  it("an open question waits for you, even after a long time", () => {
    const lines = [prompt("hi"), call("t1", "AskUserQuestion")];
    expect(state(lines, { modifiedMs: NOW - STALLED_AFTER_MS * 5 })).toBe("question");
    expect(state([...lines, result("t1"), reply("ok")])).toBe("finished");
  });

  it("keeps working while a subagent is active", () => {
    expect(state([prompt("hi"), reply("running")], { subagentModifiedMs: NOW - 1000 })).toBe(
      "working",
    );
  });

  it("counts as finished when interrupted by the person", () => {
    expect(
      state([
        prompt("hi"),
        call("t1", "Bash"),
        line("user", [{ type: "text", text: "[Request interrupted by user for tool use]" }]),
      ]),
    ).toBe("finished");
  });
});

describe("tolerant reading", () => {
  it("ignores broken lines, new types and subagents", () => {
    const session = parseSession(
      raw([
        "{broken",
        "null",
        JSON.stringify({ type: "type-from-the-future" }),
        prompt("Create level 3"),
        reply("done"),
        line("assistant", [{ type: "tool_use", id: "x", name: "Bash" }], { isSidechain: true }),
      ]),
      NOW,
    );
    expect(session).toMatchObject({ state: "finished", title: "Create level 3", branch: "level" });
  });

  it("does not invent a session when it understands nothing", () => {
    expect(parseSession(raw(["{}", "garbage"]), NOW)).toBeNull();
  });

  it("uses the person's last request as the title, without internal messages", () => {
    const session = parseSession(
      raw([prompt("Fix login"), prompt("<command-name>/clear</command-name>"), reply("ok")]),
      NOW,
    );
    expect(session?.title).toBe("Fix login");
  });

  it("quotes the path in the resume command", () => {
    const session = parseSession(raw([reply("ok")], { cwd: "/my projects/it's" }), NOW);
    expect(session?.resumeCommand).toBe(`cd '/my projects/it'\\''s' && claude --resume abc`);
  });
});
