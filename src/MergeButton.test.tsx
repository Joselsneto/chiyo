// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend } from "./backend";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
const PATH = "/example/plant-catalog";
const TITLE = "#42 feat(search)";

const waiting = () => document.querySelector(".waiting")!;
const row = () => [...waiting().querySelectorAll("li")].find((one) => one.textContent!.includes(TITLE));
const buttons = () => [...row()!.querySelectorAll("button")].map((one) => one.textContent);
const click = (label: string) =>
  act(async () => [...row()!.querySelectorAll("button")].find((one) => one.textContent === label)!.click());
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  vi.useFakeTimers();
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<App />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("asks before merging, and a second Enter cancels", async () => {
  const merge = vi.spyOn(backend, "mergePullRequest");
  await click("Merge");
  expect(buttons()).toEqual(["Changes", "Open PR", "Confirm merge", "Cancel"]);
  expect(document.activeElement!.textContent).toBe("Cancel");
  await click("Cancel");
  expect(buttons()).toEqual(["Changes", "Open PR", "Merge"]);
  expect(document.activeElement!.textContent).toBe("Merge");
  expect(merge).not.toHaveBeenCalled();
});

it("asks again when a new commit arrives", async () => {
  const [pr] = await backend.pullRequests(PATH);
  await click("Merge");
  // Only in its project: in all of them, another row could be the first one found.
  vi.spyOn(backend, "pullRequests").mockImplementation(async (path) =>
    path === PATH ? [{ ...pr!, commit: "newer" }] : [],
  );
  await wait(65_000);
  expect(buttons()).toEqual(["Changes", "Open PR", "Merge"]);
});

const refresh = () =>
  act(async () => [...document.querySelectorAll("button")].find((one) => one.textContent === "Refresh")!.click());
const alert = () => document.querySelector("[role=alert]")?.textContent;

it("says why GitHub refused, until the person refreshes or tries again", async () => {
  const merge = vi.spyOn(backend, "mergePullRequest").mockRejectedValue("GitHub: not allowed");
  await click("Merge");
  await click("Confirm merge");
  expect(alert()).toBe("#42 in plant-catalog. GitHub: not allowed");
  expect(buttons()).toEqual(["Changes", "Open PR", "Merge"]);

  merge.mockReturnValue(new Promise(() => {}));
  await click("Merge");
  await click("Confirm merge");
  expect(alert()).toBeUndefined();
});

it("says why GitHub refused also when the PR is no longer waiting", async () => {
  const [pr] = await backend.pullRequests(PATH);
  vi.spyOn(backend, "mergePullRequest").mockRejectedValue("GitHub: Head branch was modified.");
  await click("Merge");
  vi.spyOn(backend, "pullRequests").mockResolvedValue([{ ...pr!, commit: "newer", checks: "running" }]);
  await click("Confirm merge");
  expect(row()).toBeUndefined();
  expect(alert()).toBe("#42 in plant-catalog. GitHub: Head branch was modified.");

  await refresh();
  expect(alert()).toBeUndefined();
});

it("does not let the next refresh take the place of the one after a merge", async () => {
  const found = await backend.pullRequests(PATH);
  const live = await backend.liveSessions();
  let isMerged = false;
  vi.spyOn(backend, "mergePullRequest").mockImplementation(async () => {
    await later(500);
    isMerged = true;
  });
  // One that started before the merge ends after it, and GitHub takes longer than until the next.
  vi.spyOn(backend, "liveSessions").mockImplementation(async () => {
    await later(1_000);
    return live;
  });
  vi.spyOn(backend, "pullRequests").mockImplementation(async (path) => {
    const now = path === PATH && !isMerged ? found : [];
    await later(6_000);
    return now;
  });
  await wait(4_800);
  await click("Merge");
  await click("Confirm merge");
  await wait(8_000);
  expect(row()).toBeUndefined();
  await wait(20_000);
  expect(row()).toBeUndefined();
});

it("still updates the board when every refresh is slow and one was forced", async () => {
  const [pr] = await backend.pullRequests(PATH);
  const sessions = backend.sessions;
  vi.spyOn(backend, "sessions").mockImplementation(async (...args) => {
    await later(7_000);
    return sessions(...args);
  });
  await wait(9_000);
  await refresh();
  vi.spyOn(backend, "pullRequests").mockResolvedValue([{ ...pr!, title: "Changed" }]);
  await wait(20_000);
  expect(document.querySelector(".waiting")!.textContent).toContain("#42 Changed");
});

// The last one, because the sample PR is gone after it.
it("takes the PR off the board, also when an older read ends later", async () => {
  const merge = vi.spyOn(backend, "mergePullRequest");
  const read = backend.pullRequests;
  let isSlow = true;
  vi.spyOn(backend, "pullRequests").mockImplementation(async (path) => {
    const wasSlow = isSlow;
    const found = await read(path);
    if (wasSlow) await new Promise((done) => setTimeout(done, 4_000));
    return found;
  });
  await wait(60_000);
  expect(backend.pullRequests).toHaveBeenCalledWith(PATH);
  isSlow = false;
  await click("Merge");
  await click("Confirm merge");
  expect(buttons()).toEqual(["Changes", "Open PR", "Merging…", "Cancel"]);
  await wait(1_500);
  expect(merge).toHaveBeenCalledOnce();
  expect(row()).toBeUndefined();
  await wait(3_000);
  expect(row()).toBeUndefined();
});
