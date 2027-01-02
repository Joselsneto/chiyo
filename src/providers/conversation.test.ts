import { describe, expect, it, vi } from "vitest";
import { readConversation, type Page } from ".";
import { parseMessages as parseClaudeCode } from "./claude-code";
import { parseMessages as parseCodex } from "./codex";

describe("a Claude Code conversation", () => {
  const line = (type: string, content: unknown, extra: object = {}) =>
    JSON.stringify({ type, message: { role: type, content }, ...extra });
  const human = { origin: { kind: "human" } };
  const call = (name: string, input: object) =>
    line("assistant", [{ type: "tool_use", id: "t", name, input }]);
  const said = (...lines: string[]) =>
    lines.flatMap(parseClaudeCode).map(({ from, text }) => `${from}: ${text}`);

  it("has what the person asked, what the agent answered and what it did", () => {
    expect(
      said(
        line("user", "Create level 3", human),
        line("assistant", [{ type: "thinking", thinking: "hm" }]),
        line("assistant", [{ type: "text", text: "On it." }]),
        call("Bash", { command: "ls", description: "List files" }),
        line("user", [{ type: "tool_result", tool_use_id: "t", content: "a b" }]),
        call("Write", { file_path: "/a.ts", content: "x" }),
        call("Future", { thing: 1 }),
      ),
    ).toEqual([
      "person: Create level 3",
      "agent: On it.",
      "action: Bash: ls",
      "action: Write: /a.ts",
      "action: Future",
    ]);
  });

  it("says which text ended the turn, and not one before a tool call or an error", () => {
    const text = (stop_reason: string, model = "claude-opus-5-6") =>
      JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "text", text: "Done." }], stop_reason, model },
      });
    const ends = (line: string) => parseClaudeCode(line).map(({ endsTurn }) => endsTurn ?? false);
    expect(ends(text("end_turn"))).toEqual([true]);
    expect(ends(text("tool_use"))).toEqual([false]);
    expect(ends(text("max_tokens"))).toEqual([false]);
    expect(ends(text("stop_sequence", "<synthetic>"))).toEqual([false]);
    expect(ends(text("end_turn", "<synthetic>"))).toEqual([false]);
  });

  it("leaves out unknown lines, subagents and internal messages", () => {
    const text = [{ type: "text", text: "inner" }];
    expect(
      said(
        "{broken",
        "5",
        JSON.stringify({ type: "from-the-future", message: 3 }),
        line("assistant", text, { isSidechain: true }),
        line("user", "skill", { isMeta: true }),
        line("user", "This session is being continued", { isCompactSummary: true }),
        line("user", "<local-command-stdout>ok</local-command-stdout>"),
        line("user", "a task ended", { origin: { kind: "task-notification" } }),
        line("user", "<system-reminder>be nice</system-reminder>", human),
      ),
    ).toEqual([]);
  });

  it("shows what the person typed, without what was put around it", () => {
    const command =
      "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>12</command-args>";
    expect(
      said(
        line("user", "<system-reminder>x</system-reminder>\nGo on", human),
        line("user", "<div> is not closed", human),
        line("user", command),
        line("user", "<bash-input>ls</bash-input><bash-stdout>a</bash-stdout>", human),
        line("user", [{ type: "image" }, { type: "text", text: "Like this" }], human),
      ),
    ).toEqual([
      "person: Go on",
      "person: <div> is not closed",
      "person: /review 12",
      "person: ! ls",
      "person: [image]\n\nLike this",
    ]);
  });

  it("has what was typed while the agent worked, but not what other agents sent it", () => {
    const queued = (attachment: object) =>
      JSON.stringify({ type: "attachment", attachment: { type: "queued_command", ...attachment } });
    expect(
      said(
        queued({ commandMode: "prompt", prompt: "Also level 4", ...human }),
        queued({ commandMode: "prompt", prompt: "report", isMeta: true, origin: { kind: "peer" } }),
        queued({ commandMode: "task-notification", prompt: "done" }),
      ),
    ).toEqual(["person: Also level 4"]);
  });

  it("spells out a question, its options and what was picked", () => {
    const questions = [{ question: "Tea or coffee?", options: [{ label: "Tea" }, { label: "Coffee" }] }];
    const picked = line("user", [{ type: "tool_result", tool_use_id: "t" }], {
      toolUseResult: { questions, answers: { "Tea or coffee?": "Tea" } },
    });
    expect(said(call("AskUserQuestion", { questions }), picked)).toEqual([
      "agent: Tea or coffee?\n- Tea\n- Coffee",
      "person: Tea",
    ]);
    expect(said(call("ExitPlanMode", { plan: "1. Dig" }))).toEqual(["agent: 1. Dig"]);
    expect(said(call("AskUserQuestion", { questions: [5] }))).toEqual(["action: AskUserQuestion"]);
  });

  it("says where the person interrupted it", () => {
    expect(said(line("user", [{ type: "text", text: "[Request interrupted by user]" }]))).toEqual([
      "action: Interrupted by you",
    ]);
  });
});

it("a Codex conversation becomes the same kind of messages", () => {
  const item = (payload: object) => JSON.stringify({ type: "response_item", payload });
  const message = (role: string, text: string) =>
    item({ type: "message", role, content: [{ type: "text", text }] });
  const call = (name: string, args: object) =>
    item({ type: "function_call", name, arguments: JSON.stringify(args), call_id: "c" });
  const lines = [
    JSON.stringify({ type: "session_meta", payload: { id: "abc" } }),
    message("developer", "rules"),
    message("user", "<environment_context>x</environment_context>"),
    message("user", "Create level 3"),
    item({ type: "reasoning", summary: [] }),
    call("exec_command", { cmd: "ls" }),
    item({ type: "function_call_output", call_id: "c", output: "a" }),
    item({ type: "custom_tool_call", name: "apply_patch", input: "*** Add File: a.ts\n+x\n*** Update File: b.ts" }),
    item({ type: "web_search_call", action: { type: "search", query: "tea" } }),
    call("request_user_input", { questions: [{ question: "Tea?", options: [{ label: "Yes" }] }] }),
    JSON.stringify({ type: "event_msg", payload: { type: "agent_message", message: "Done." } }),
    message("assistant", "Done."),
    JSON.stringify({ type: "event_msg", payload: { type: "turn_aborted" } }),
    "{broken",
  ];
  expect(lines.flatMap(parseCodex).map(({ from, text }) => `${from}: ${text}`)).toEqual([
    "person: Create level 3",
    "action: exec_command: ls",
    "action: apply_patch: a.ts, b.ts",
    "action: web_search: tea",
    "agent: Tea?\n- Yes",
    "agent: Done.",
    "action: Interrupted",
  ]);
});

describe("how much is read", () => {
  const transcript = { format: "claude-code", file: "/s.jsonl" } as const;
  const line = (type: string, content: string) => JSON.stringify({ type, message: { content } });
  /** Each page is one line long, and its position is the line's number. */
  const pagesOf = (...lines: string[]) =>
    vi.fn(async (_file: string, { after, before }: { after?: number; before?: number }): Promise<Page> => {
      const end = before ?? lines.length;
      const start = Math.max(after ?? 0, end - 1, 0);
      return { lines: lines.slice(start, end), start, end };
    });
  const file = [line("user", "one"), line("assistant", "two"), line("user", "three"), line("assistant", "four"), "{}"];

  it("goes back to the last request, and earlier to the one before it", async () => {
    const read = pagesOf(...file);
    const last = await readConversation(transcript, {}, read);
    expect(last).toMatchObject({ start: 2, end: 5 });
    expect(last.messages.map(({ text }) => text)).toEqual(["three", "four"]);

    const earlier = await readConversation(transcript, { before: last.start }, read);
    expect(earlier).toMatchObject({ start: 0, end: 2 });
    const ids = [...earlier.messages, ...last.messages].map(({ id }) => id);
    expect(new Set(ids).size).toBe(4);
  });

  it("reads only once for what is new", async () => {
    const read = pagesOf(...file);
    expect(await readConversation(transcript, { after: 5 }, read)).toEqual({ messages: [], start: 5, end: 5 });
    expect(read).toHaveBeenCalledOnce();
  });

  it("leaves no gap when a lot was written, even beyond the limit", async () => {
    const lines = Array.from({ length: 50 }, (_, n) => line("assistant", `${n}`));
    const found = await readConversation(transcript, { after: 3 }, pagesOf(...lines));
    expect(found).toMatchObject({ start: 3, end: 50 });
    expect(found.messages.map(({ text }) => text)).toEqual(lines.slice(3).map((_, n) => `${n + 3}`));
  });

  it("gives up after some MB without a request", async () => {
    const read = pagesOf(...Array.from({ length: 100 }, () => "{}"));
    expect((await readConversation(transcript, {}, read)).start).toBe(84);
  });
});
