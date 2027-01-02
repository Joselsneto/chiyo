import { describe, expect, it, vi } from "vitest";
import { findReply, parseLiveSessions, sendReply, type ClaudeCli } from "./claude-code";
import type { RawSession } from "./shared";

const ID = "1eef8306-a7e3-49c6-9a4f-2a3ae2d74bec";
const reply = { id: ID, cwd: "/projects/game", lastMessage: null };

const live = (agent?: object) =>
  parseLiveSessions(JSON.stringify(agent ? [{ sessionId: ID, ...agent }] : []));
const BACKGROUND = { kind: "background", status: "idle", state: "done" };
const IN_A_WINDOW = { kind: "interactive", status: "idle" };

const line = (type: string, content: unknown, extra: object = {}) =>
  JSON.stringify({ type, message: { role: type, content }, ...extra });
const text = (value: string) => line("assistant", [{ type: "text", text: value }]);
const call = (id: string, name: string, input: object) =>
  line("assistant", [{ type: "tool_use", id, name, input }]);
const result = (id: string) => line("user", [{ type: "tool_result", tool_use_id: id }]);

const raw = (lines: string[]): RawSession => ({
  provider: "claude-code",
  id: ID,
  cwd: "/projects/game",
  file: "/sessions/abc.jsonl",
  modifiedMs: 0,
  subagentModifiedMs: null,
  lines,
});

describe("who can be answered", () => {
  const find = (...args: [Parameters<typeof findReply>[1], Parameters<typeof findReply>[2]]) =>
    findReply(raw([]), ...args);

  it("a session on its own, or already closed", () => {
    expect(find("finished", live(BACKGROUND))).toEqual(reply);
    expect(find("question", live())).toEqual(reply);
  });

  it("not one open in a terminal or another app, even in an unknown state", () => {
    expect(find("finished", live(IN_A_WINDOW))).toBe("open-elsewhere");
    expect(find("finished", live({ kind: "from the future" }))).toBe("open-elsewhere");
  });

  it("not one whose question is not in the file, since it would forget asking", () => {
    const waiting = live({ kind: "background", status: "waiting", waitingFor: "input needed" });
    const question = call("t1", "AskUserQuestion", { questions: [{ question: "Tea?" }] });
    expect(findReply(raw([text("Let me ask.")]), "question", waiting)).toBe("terminal-only");
    expect(findReply(raw([text("Let me ask."), question]), "question", waiting)).toMatchObject({
      lastMessage: "Let me ask.\n\nTea?",
    });
  });

  it("one that asked in plain text and ended its turn", () => {
    const blocked = live({ kind: "background", status: "idle", state: "blocked" });
    expect(findReply(raw([text("Tea?")]), "question", blocked)).toMatchObject({
      lastMessage: "Tea?",
    });
  });

  it("not one that is working, or when it is not known what is running", () => {
    expect(find("working", live(BACKGROUND))).toBeNull();
    expect(find("finished", null)).toBeNull();
  });
});

describe("what is being answered", () => {
  const message = (...lines: string[]) => {
    const found = findReply(raw(lines), "finished", live());
    return found && typeof found === "object" ? found.lastMessage : found;
  };

  it("is the last thing the agent wrote", () => {
    expect(message(text("first"), call("t1", "Bash", {}), result("t1"), text("last"))).toBe("last");
  });

  it("includes the actions still waiting, but not the ones already done", () => {
    const lines = [
      text("Installing."),
      call("t1", "Bash", { command: "ls" }),
      result("t1"),
      call("t2", "Bash", { command: "pnpm add sharp" }),
      call("t3", "Write", { file_path: "/a.ts", content: "x" }),
    ];
    expect(message(...lines)).toBe("Installing.\n\nBash: pnpm add sharp\n\nWrite: /a.ts");
  });

  it("spells out a question and its options", () => {
    const questions = [{ question: "Tea or coffee?", options: [{ label: "Tea" }, { label: "Coffee" }] }];
    expect(message(call("t1", "AskUserQuestion", { questions }))).toBe(
      "Tea or coffee?\n- Tea\n- Coffee",
    );
  });

  it("does not bring back what was said before the last request, or by a subagent", () => {
    const subagent = line("assistant", [{ type: "text", text: "inner" }], { isSidechain: true });
    expect(message(text("old"), line("user", "new request"), subagent)).toBeNull();
  });

  it("survives shapes it does not know", () => {
    expect(message("{broken", call("t1", "Future", { questions: [5] }))).toBe(null);
    expect(message(call("t1", "Future", { thing: 1 }))).toBe("Future");
  });
});

describe("sending an answer", () => {
  const cli = (agents: ReturnType<typeof live> | null, output = "backgrounded · 1eef8306") => {
    const calls: string[] = [];
    const fake: ClaudeCli = {
      live: async () => agents,
      stop: vi.fn(async () => void calls.push("stop")),
      resume: vi.fn(async () => (calls.push("resume"), output)),
    };
    return { ...fake, calls };
  };

  it("continues a closed session with the text as written", async () => {
    const fake = cli(live());
    await sendReply(reply, '--model "x"\n$(id)', fake, 0);
    expect(fake.calls).toEqual(["resume"]);
    expect(fake.resume).toHaveBeenCalledWith(reply, '--model "x"\n$(id)');
  });

  it("ends the process of a background session first, or it would answer in a copy", async () => {
    const fake = cli(live(BACKGROUND));
    await sendReply(reply, "go", fake, 0);
    expect(fake.calls).toEqual(["stop", "resume"]);
  });

  it("touches nothing if it was opened elsewhere, went back to work or cannot be checked", async () => {
    for (const agents of [live(IN_A_WINDOW), live({ kind: "background", status: "busy" }), null]) {
      const fake = cli(agents);
      await expect(sendReply(reply, "go", fake, 0)).rejects.toMatch("Nothing was sent");
      expect(fake.calls).toEqual([]);
    }
  });

  it("does not send if the process could not be ended", async () => {
    const fake = { ...cli(live(BACKGROUND)), stop: () => Promise.reject("no such session") };
    await expect(sendReply(reply, "go", fake, 0)).rejects.toBe("no such session");
    expect(fake.calls).toEqual([]);
  });

  it("says so when the answer went to a copy", async () => {
    await expect(sendReply(reply, "go", cli(live(), "backgrounded · a7064f54"), 0)).rejects.toMatch(
      "copy",
    );
  });
});
