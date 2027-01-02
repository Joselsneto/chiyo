import { describe, expect, it } from "vitest";
import { parseLiveStates, parseSession } from "./claude-code";
import { STALLED_AFTER_MS, type LiveStates, type RawSession } from "./shared";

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
  cwdExists: true,
  file: "/sessions/abc.jsonl",
  modifiedMs: NOW - 1000,
  subagentModifiedMs: null,
  lines,
  ...over,
});

const state = (lines: string[], over?: Partial<RawSession>) =>
  parseSession(raw(lines, over), NOW, NOT_LISTED)?.state;

const NOT_LISTED: LiveStates = new Map();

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

describe("what Claude Code says about running sessions", () => {
  const liveState = (agent: object, lines: string[], over?: Partial<RawSession>) => {
    const live = parseLiveStates(JSON.stringify([{ sessionId: "abc", ...agent }]));
    return parseSession(raw(lines, over), NOW, live)?.state;
  };
  const midTask = [prompt("hi"), call("t1", "Bash")];
  const quiet = { modifiedMs: NOW - STALLED_AFTER_MS * 3 };

  it("knows right away when it asks for permission", () => {
    const agent = { status: "waiting", waitingFor: "permission prompt" };
    expect(liveState(agent, midTask)).toBe("permission");
  });

  it("any other wait needs an answer, even one it does not know yet", () => {
    for (const waitingFor of ["input needed", "something from the future", undefined]) {
      expect(liveState({ status: "waiting", waitingFor }, midTask)).toBe("question");
    }
  });

  it("a slow command is work, not a stalled agent", () => {
    expect(liveState({ status: "busy" }, midTask, quiet)).toBe("working");
  });

  it("is finished when idle, unless a subagent is still active", () => {
    expect(liveState({ status: "idle" }, midTask)).toBe("finished");
    expect(liveState({ status: "idle" }, midTask, { subagentModifiedMs: NOW - 1000 })).toBe(
      "working",
    );
  });

  it("an idle background session can be between steps, or stuck until you act", () => {
    const ended = [prompt("hi"), reply("ok")];
    expect(liveState({ status: "idle", state: "working" }, ended)).toBe("working");
    expect(liveState({ status: "idle", state: "blocked" }, ended)).toBe("question");
    expect(liveState({ status: "idle", state: "done" }, ended)).toBe("finished");
  });

  it("falls back to the file when it says nothing about the session", () => {
    expect(liveState({ sessionId: "other", status: "busy" }, midTask, quiet)).toBe("stalled");
    expect(liveState({ status: "from-the-future" }, midTask)).toBe("working");
  });

  it("ignores entries it does not understand", () => {
    expect(parseLiveStates('[null, 5, {"status": "busy"}]').size).toBe(0);
    expect(parseLiveStates('{"not": "a list"}').size).toBe(0);
  });
});

describe("a usage limit", () => {
  /** As 2.1.358 writes it. */
  const error = (apiError: string, quotaLimits?: object) =>
    line("assistant", [{ type: "text", text: "You've hit your 5-hour limit" }], {
      apiError,
      quotaLimits,
      error: "rate_limit",
      isApiErrorMessage: true,
    });
  const reached = error("usage_limit_reached", { status: "rejected", resetsAt: 1_798_894_603 });
  const limit = (...lines: string[]) => parseSession(raw(lines), NOW, NOT_LISTED)?.limit;

  it("says when it ends", () => {
    expect(limit(prompt("hi"), reached)).toEqual({
      text: "You've hit your 5-hour limit",
      endsAt: 1_798_894_603_000,
    });
  });

  it("is over once the conversation goes on", () => {
    expect(limit(reached, prompt("go on"))).toBeUndefined();
    expect(limit(reached, prompt("go on"), reply("done"))).toBeUndefined();
  });

  it("is not any other error, or one without a time", () => {
    expect(limit(error("usage_limit_reached"))).toBeUndefined();
    expect(limit(error("usage_limit_reached", { resetsAt: null }))).toBeUndefined();
    expect(limit(error("overloaded", { resetsAt: 1_798_894_603 }))).toBeUndefined();
    expect(limit(reply("You've hit your 5-hour limit · resets 9:56am"))).toBeUndefined();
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
      NOT_LISTED,
    );
    expect(session).toMatchObject({ state: "finished", title: "Create level 3", branch: "level" });
  });

  it("does not invent a session when it understands nothing", () => {
    expect(parseSession(raw(["{}", "garbage"]), NOW, NOT_LISTED)).toBeNull();
  });

  it("uses the person's last request as the title, without internal messages", () => {
    const session = parseSession(
      raw([prompt("Fix login"), prompt("<command-name>/clear</command-name>"), reply("ok")]),
      NOW,
      NOT_LISTED,
    );
    expect(session?.title).toBe("Fix login");
  });

  it("keeps the title when metadata pushes the request out of the lines that were read", () => {
    const title = (...lines: string[]) => parseSession(raw(lines), NOW, NOT_LISTED)?.title;
    const reminder = (lastPrompt: unknown) => JSON.stringify({ type: "last-prompt", lastPrompt });
    const metadata = JSON.stringify({ type: "attachment", attachment: { type: "prompt_snapshot" } });

    expect(title(metadata, reply("ok"), reminder("Fix login"))).toBe("Fix login");
    expect(title(reminder("Fix login"), prompt("Create level 3"), reply("ok"))).toBe(
      "Create level 3",
    );
    expect(title(reply("ok"), reminder(null))).toBe("level");
  });

  it("quotes the path in the resume command", () => {
    const session = parseSession(
      raw([reply("ok")], { cwd: "/my projects/it's" }),
      NOW,
      NOT_LISTED,
    );
    expect(session?.resumeCommand).toBe(`cd '/my projects/it'\\''s' && claude --resume abc`);
  });
});
