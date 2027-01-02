import { describe, expect, it } from "vitest";
import { parseSession } from "./codex";
import { STALLED_AFTER_MS, type RawSession } from "./shared";

const NOW = Date.parse("2027-01-02T12:00:00Z");

const line = (type: string, payload: object) =>
  JSON.stringify({ timestamp: "2027-01-02T11:59:00.000Z", type, payload });
const event = (type: string, extra: object = {}) => line("event_msg", { type, ...extra });
const meta = (id: string, branch: string) =>
  line("session_meta", {
    id,
    cwd: "/projects/game",
    originator: "codex-tui",
    cli_version: "0.140.0",
    source: "cli",
    base_instructions: { text: "You are an agent." },
    git: { commit_hash: "0000000", branch, repository_url: "https://example.com/game.git" },
  });
const message = (role: string, ...texts: string[]) =>
  line("response_item", {
    type: "message",
    role,
    content: texts.map((text) => ({
      type: role === "assistant" ? "output_text" : "input_text",
      text,
    })),
  });
const call = (id: string, name: string) =>
  line("response_item", { type: "function_call", name, arguments: "{}", call_id: id });
const result = (id: string) =>
  line("response_item", { type: "function_call_output", call_id: id, output: "{}" });

const header = meta("abc", "level");
const started = event("task_started", { turn_id: "t", collaboration_mode_kind: "default" });
const complete = event("task_complete", { turn_id: "t", last_agent_message: "done" });
const aborted = event("turn_aborted", { turn_id: "t", reason: "interrupted" });
const tokens = event("token_count", { info: null, rate_limits: {} });
const prompt = message("user", "Create level 3");

const raw = (lines: string[], over: Partial<RawSession> = {}): RawSession => ({
  provider: "codex",
  id: "abc",
  cwd: "/projects/game",
  cwdExists: true,
  file: "/sessions/abc.jsonl",
  modifiedMs: NOW - 1000,
  subagentModifiedMs: null,
  lines: [header, ...lines],
  ...over,
});
const parse = (lines: string[], over?: Partial<RawSession>) => parseSession(raw(lines, over), NOW);
const state = (lines: string[], over?: Partial<RawSession>) => parse(lines, over)?.state;
const title = (...lines: string[]) => parse([started, ...lines])?.title;

describe("session state", () => {
  it("is working while the turn is open, and finished when it completes", () => {
    const turn = [started, prompt, call("c1", "exec_command")];
    expect(state(turn)).toBe("working");
    expect(state([...turn, result("c1"), message("assistant", "done"), tokens])).toBe("working");
    expect(state([...turn, result("c1"), message("assistant", "done"), complete])).toBe("finished");
  });

  it("is working again when the next turn starts", () => {
    expect(state([started, prompt, complete, header, started])).toBe("working");
  });

  it("counts as finished when interrupted by the person", () => {
    const asked = [started, prompt, call("c1", "request_user_input")];
    expect(state([...asked, message("user", "<turn_aborted>"), aborted])).toBe("finished");
  });

  it("stays finished when a background command writes after the end", () => {
    const late = event("exec_command_end", { call_id: "c1", exit_code: 0 });
    expect(state([started, prompt, complete, late])).toBe("finished");
  });

  it("is still open when the turn is too long for its start to be read", () => {
    expect(state([call("c1", "exec_command"), result("c1")])).toBe("working");
  });

  it("becomes stalled after a long silence mid-turn", () => {
    const quiet = { modifiedMs: NOW - STALLED_AFTER_MS };
    expect(state([started, prompt, call("c1", "exec_command")], quiet)).toBe("stalled");
    expect(state([started, prompt, complete], quiet)).toBe("finished");
  });

  it("an open question waits for you, even after a long time", () => {
    const asked = [started, prompt, call("c1", "request_user_input"), tokens];
    expect(state(asked, { modifiedMs: NOW - STALLED_AFTER_MS * 5 })).toBe("question");
    expect(state([...asked, result("c1")])).toBe("working");
  });
});

describe("title", () => {
  it("is the person's last request, without the context added by Codex", () => {
    expect(
      title(
        message("user", "# AGENTS.md instructions for /projects/game\n\nBe brief."),
        prompt,
        message("developer", "Permissions"),
        message("user", "<environment_context>\n  <cwd>/projects/game</cwd>"),
        message("assistant", "ok"),
      ),
    ).toBe("Create level 3");
  });

  it("skips images and the list of attached files", () => {
    expect(title(message("user", "<image name=[Image #1]>", "</image>", "Match this color"))).toBe(
      "Match this color",
    );
    const attached =
      "# Files mentioned by the user:\n\n## map.png: /tmp/map.png\n\n## My request for Codex:\nUse this map\n";
    expect(title(message("user", attached))).toBe("Use this map");
  });

  it("falls back to the session's own latest branch", () => {
    expect(title(meta("abc", "level-3"), meta("parent", "main"))).toBe("level-3");
  });
});

describe("tolerant reading", () => {
  it("ignores broken lines and new types", () => {
    const session = parse([
      "{broken",
      "null",
      line("type-from-the-future", { type: "task_complete" }),
      JSON.stringify({ type: "event_msg", payload: "text" }),
      line("response_item", { type: "message", role: "user", content: "text" }),
      started,
      prompt,
      event("event-from-the-future"),
    ]);
    expect(session).toMatchObject({ state: "working", title: "Create level 3", branch: "level" });
  });

  it("does not invent a session when there is no turn or nothing is understood", () => {
    expect(parse([])).toBeNull();
    expect(parseSession(raw([], { lines: ["{}", "garbage"] }), NOW)).toBeNull();
  });
});

it("names the provider and resumes in the session's folder", () => {
  expect(parse([started, prompt], { cwd: "/my projects/it's" })).toMatchObject({
    provider: "Codex",
    resumeCommand: `cd '/my projects/it'\\''s' && codex resume abc`,
  });
});
