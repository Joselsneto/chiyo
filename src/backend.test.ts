// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

import { backend } from "./backend";

beforeEach(() => {
  invoke.mockClear();
  localStorage.clear();
});

it("passes only what was chosen for a new session, and nothing unknown", async () => {
  await backend.startSession("/game", "Fix it", {});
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
