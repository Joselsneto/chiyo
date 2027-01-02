// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend } from "./backend";
import type { Session, SessionState } from "./domain/types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let state: SessionState;
const notify = vi.spyOn(backend, "notify");
const saveNotifies = vi.spyOn(backend, "saveNotifies");

const session = (): Session => ({
  id: "s1",
  provider: "Claude Code",
  state,
  title: "Create level",
  branch: null,
  cwd: "/projects/game",
  lastActivity: Date.now(),
  resumeCommand: "claude --resume s1",
  reply: "unknown",
  transcript: { format: "claude-code", file: "/sessions/s1.jsonl" },
});

const click = (label: string) =>
  act(async () => {
    const buttons = [...document.querySelectorAll("button")];
    buttons.find((button) => button.textContent === label)!.click();
  });

async function readAs(next: SessionState) {
  state = next;
  await click("Refresh");
}

beforeEach(async () => {
  state = "question";
  vi.spyOn(backend, "listProjects").mockResolvedValue([{ name: "game", path: "/game" }]);
  vi.spyOn(backend, "sessions").mockImplementation(async () => [session()]);
  vi.spyOn(backend, "pullRequests").mockResolvedValue([]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<App />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

it("notifies once when something starts waiting, and not for what already was", async () => {
  await readAs("question");
  expect(notify).not.toHaveBeenCalled();
  await readAs("working");
  await readAs("question");
  await readAs("question");
  expect(notify.mock.calls).toEqual([
    [{ title: "game", body: "Create level\nClaude Code needs your answer" }],
  ]);
});

it("stays quiet when turned off, and does not catch up when turned on again", async () => {
  await click("Notifications: on");
  expect(saveNotifies).toHaveBeenLastCalledWith(false);
  await readAs("working");
  await readAs("question");
  await click("Notifications: off");
  await readAs("question");
  expect(notify).not.toHaveBeenCalled();
});
