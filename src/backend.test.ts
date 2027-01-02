// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

import { backend } from "./backend";

beforeEach(() => {
  invoke.mockReset().mockResolvedValue("backgrounded · 6ceeb272 · Fix it\n");
  localStorage.clear();
});

it("passes only what was chosen for a new session, and nothing unknown", async () => {
  expect(await backend.startSession("/game", "Fix it", {})).toBe("claude-code-6ceeb272");
  await backend.startSession("/game", "Fix it", { model: "sonnet", effort: "low" });
  await expect(backend.startSession("/game", "Fix it", { model: "gpt" })).rejects.toContain("gpt");
  expect(invoke.mock.calls).toEqual([
    ["start_claude_session", { path: "/game", prompt: "Fix it" }],
    ["start_claude_session", { path: "/game", prompt: "Fix it", model: "sonnet", effort: "low" }],
  ]);
});

it("remembers the last choice after the app closes", () => {
  expect(backend.loadChosen()).toEqual({});
  backend.saveChosen({ effort: "max" });
  expect(localStorage.length).toBe(1);
  expect(backend.loadChosen()).toEqual({ effort: "max" });
});

it("does not take it as not started when the answer says no id", async () => {
  invoke.mockResolvedValue("something new\n");
  await expect(backend.startSession("/game", "Fix it", {})).rejects.toContain("Check the board");
});

it("stops a session, and accepts that it already ended, but not that it is unknown", async () => {
  const running = JSON.stringify([{ sessionId: "6ceeb272-whole", kind: "background" }]);
  const answers = (live: () => Promise<string>) =>
    invoke.mockImplementation((command) =>
      command === "read_claude_agents" ? live() : Promise.reject("no such session"),
    );
  invoke.mockResolvedValue(null);
  await backend.stopSession("claude-code-6ceeb272");
  expect(invoke.mock.lastCall).toEqual(["stop_claude_session", { id: "6ceeb272" }]);

  answers(async () => "[]");
  await backend.stopSession("claude-code-6ceeb272");
  answers(async () => running);
  await expect(backend.stopSession("claude-code-6ceeb272")).rejects.toBe("no such session");
  answers(() => Promise.reject("too slow"));
  await expect(backend.stopSession("claude-code-6ceeb272")).rejects.toBe("no such session");
});

it("refuses a stored factory it does not understand, instead of starting from an empty one", async () => {
  const stored = { version: 1, factory: { agents: [], belts: [] }, runs: [], chats: {} };
  invoke.mockResolvedValueOnce(null).mockResolvedValueOnce(stored);
  expect(await backend.loadFactory("/game")).toEqual({ ...stored, version: 0 });
  expect(await backend.loadFactory("/game")).toEqual(stored);
  for (const broken of [{}, [], { ...stored, runs: [{}] }, { ...stored, factory: { agents: [] } }]) {
    invoke.mockResolvedValueOnce(broken);
    await expect(backend.loadFactory("/game")).rejects.toContain("does not understand");
  }
});

it("reads the changes of a PR, and merges it, only at the commit the person saw", async () => {
  invoke.mockResolvedValueOnce(
    JSON.stringify([{ number: 7, updatedAt: "2027-01-02T12:00:00Z", baseRefOid: "523469f", headRefOid: "0514bb7", labels: [] }]),
  );
  const [pr] = await backend.pullRequests("/game");
  invoke.mockResolvedValueOnce("[]");
  await backend.changes("/game", pr!);
  expect(invoke.mock.lastCall).toEqual([
    "read_changes",
    { path: "/game", base: "523469f", commit: "0514bb7" },
  ]);
  await backend.mergePullRequest("/game", pr!);
  expect(invoke.mock.lastCall).toEqual([
    "merge_pull_request",
    { path: "/game", number: 7, commit: "0514bb7" },
  ]);
});
