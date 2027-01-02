// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "./backend";
import { useBoards } from "./useBoards";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let boards: ReturnType<typeof useBoards>;
const PATH = "/example/tide-clock";
const start = vi.spyOn(backend, "startSession");
const notify = vi.spyOn(backend, "notify");

function Screen() {
  boards = useBoards();
  return null;
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const itemsOf = (path: string) =>
  boards.boards.find(({ project }) => project.path === path)?.items.map(({ title, reason }) => `${title}. ${reason}`);

beforeEach(async () => {
  vi.useFakeTimers();
  root = createRoot(document.body);
  // Everything runs twice in it, which must not start anything twice.
  await act(async () =>
    root.render(
      <StrictMode>
        <Screen />
      </StrictMode>,
    ),
  );
  start.mockClear();
  notify.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

it("takes a task through a factory, starting each agent once", async () => {
  await act(() => boards.factoryOf(PATH).run("Show the moon"));
  await wait(120_000);
  const [run] = boards.factoryOf(PATH).record.runs;
  expect(run?.steps.map(({ agentId, outcome }) => [agentId, outcome])).toEqual([
    ["planner", null],
    ["builder", null],
    ["reviewer", "changes"],
    ["builder", null],
    ["reviewer", "approved"],
  ]);
  expect(run?.endedAt).not.toBeNull();
  const started = start.mock.calls.filter(([path]) => path.startsWith(PATH));
  expect(started).toHaveLength(5);
  const notified = notify.mock.calls.filter(([{ title }]) => title === "tide-clock");
  expect(notified).toEqual([
    [{ title: "tide-clock", body: "Reviewer: Show the moon\nClaude Code ended its turn" }],
  ]);
});

it("says on the board that a run needs the person, and not each of its sessions", () => {
  expect(itemsOf("/example/recipe-box")).toEqual([
    "Reviewer: Scale a recipe to any number of people. Choose where its result goes",
  ]);
});

it("does not take a project off the board while its agents are at work", async () => {
  const remove = vi.spyOn(backend, "removeProject");
  await act(() => boards.removeProject("/example/workshop-site"));
  expect(remove).not.toHaveBeenCalled();
  expect(boards.error).toBe("Stop this project's factory first.");
});

it("goes on after a usage limit without calling the person", async () => {
  const path = "/example/bike-routes";
  const states = () => boards.factoryOf(path).record.runs[0]!.steps.map(({ state }) => state);
  expect(states()).toEqual(["done", "paused"]);
  expect(itemsOf(path)![0]).toContain("Paused by the usage limit until");
  const reply = vi.spyOn(backend, "reply");
  await wait(41 * 60_000 + 10_000);
  expect(reply).toHaveBeenCalledOnce();
  const bodies = notify.mock.calls.filter(([{ title }]) => title === "bike-routes").map(([{ body }]) => body);
  expect(bodies.filter((body) => body.includes("needs your answer"))).toEqual([]);
});

it("starts a factory by itself at its time, and tells it like any other run", async () => {
  const at = new Date(Date.now() + 120_000);
  const time = [at.getHours(), at.getMinutes()].map((part) => `${part}`.padStart(2, "0")).join(":");
  await act(() => boards.factoryOf(PATH).setDaily({ task: "Look for upkeep", time, on: true }));
  await wait(50_000);
  expect(start).not.toHaveBeenCalled();
  await wait(75_000);
  expect(boards.factoryOf(PATH).record.runs[0]).toMatchObject({ byItself: true });
  expect(itemsOf(PATH)).toContainEqual(expect.stringContaining(": Look for upkeep."));
  await wait(180_000);
  expect(notify.mock.calls.filter(([{ title }]) => title === "tide-clock")).toHaveLength(1);
});

it("goes through a backlog by itself, and calls the person for the result of each task", async () => {
  for (const task of ["Show the moon", "Show the sun"]) {
    await act(() => boards.factoryOf(PATH).addToBacklog(task));
  }
  await act(() => boards.factoryOf(PATH).setBacklogOn(true));
  await wait(300_000);
  const { runs, backlog } = boards.factoryOf(PATH).record;
  expect(runs.slice(0, 2).map(({ task }) => task)).toEqual(["Show the sun", "Show the moon"]);
  expect(runs[0]?.endedAt).not.toBeNull();
  expect(backlog).toEqual({ tasks: [], on: false });
  const shown = itemsOf(PATH)!;
  expect(shown).toContain("Reviewer: Show the moon. Claude Code ended its turn");
  expect(shown).toContain("Reviewer: Show the sun. Claude Code ended its turn");
});
