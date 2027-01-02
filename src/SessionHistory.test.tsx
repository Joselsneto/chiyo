// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Only the computer is fake. What is behind it is what the real app runs.
const invoke = vi.hoisted(() => vi.fn<(command: string, args?: object) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));

const REFRESH_MS = 5_000;
const CANNOT_CHECK = "Could not check whether it is open elsewhere";

let root: Root;
/** What `claude agents --json` prints. Null when it fails. */
let agents: object[] | null;
let recent: object[];

const session = (id: string) => ({
  provider: "claude-code",
  id,
  cwd: "/game",
  cwdExists: true,
  file: `/${id}.jsonl`,
  modifiedMs: 0,
  subagentModifiedMs: null,
  lines: [] as string[],
});
const LINES = [
  JSON.stringify({ type: "user", message: { content: "Old request" } }),
  JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Done" }] } }),
];

const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command);
const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const click = (element: HTMLElement) => act(async () => element.click());
const refresh = () => act(() => vi.advanceTimersByTimeAsync(REFRESH_MS));
const openOlderSession = async () => {
  await click(find(".expand"));
  await click(find(".history .item-title"));
};

beforeEach(async () => {
  vi.useFakeTimers();
  agents = null;
  recent = [];
  invoke.mockImplementation(async (command) => {
    switch (command) {
      case "list_projects":
        return [{ name: "game", path: "/game" }];
      case "read_claude_agents":
        if (!agents) throw "too slow";
        return JSON.stringify(agents);
      case "read_sessions":
        return recent;
      case "read_history":
        return { sessions: [session("old")], hasMore: false };
      case "read_tail":
        return LINES;
      case "read_page":
        return { lines: LINES, start: 0, end: 1 };
      case "read_pull_requests":
        return "[]";
    }
  });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<App />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  invoke.mockReset();
  vi.useRealTimers();
});

it("an older session can be continued once a check works, with its dialog open or not", async () => {
  await openOlderSession();
  expect(find("dialog .blocked").textContent).toContain(CANNOT_CHECK);
  await refresh();
  expect(find("dialog .blocked").textContent).toContain(CANNOT_CHECK);
  expect(calls("read_history")).toHaveLength(1);

  agents = [];
  await refresh();
  expect(find("dialog .blocked")).toBeNull();
  expect(find("dialog textarea")).not.toBeNull();

  await click(find("dialog .heading button"));
  await click(find(".history .item-title"));
  expect(find("dialog textarea")).not.toBeNull();
});

it("after the check works, one open elsewhere still cannot be continued", async () => {
  await openOlderSession();
  agents = [{ sessionId: "old", kind: "interactive", status: "idle" }];
  await refresh();
  expect(find("dialog .blocked").textContent).toContain("open in a terminal or another app");
});

it("reads the files again once after a failed check, not on every refresh", async () => {
  await openOlderSession();
  for (const answer of [[], [], null, [], null, []]) {
    agents = answer;
    await refresh();
  }
  expect(calls("read_history")).toHaveLength(2);
  expect(calls("read_tail")).toHaveLength(2);
  expect(find("dialog textarea")).not.toBeNull();
});

it("recovers too when the failed check comes as a session enters the board", async () => {
  agents = [];
  await refresh();
  await openOlderSession();
  expect(find("dialog textarea")).not.toBeNull();

  agents = null;
  recent = [{ ...session("new"), lines: LINES }];
  await refresh();
  expect(find("dialog label").textContent).toContain(CANNOT_CHECK);
  agents = [];
  await refresh();
  expect(find("dialog label").textContent).not.toContain(CANNOT_CHECK);
  expect(calls("read_history")).toHaveLength(3);
});
