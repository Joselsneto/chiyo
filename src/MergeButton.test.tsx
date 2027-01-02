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
  expect(buttons()).toEqual(["Open PR", "Confirm merge", "Cancel"]);
  expect(document.activeElement!.textContent).toBe("Cancel");
  await click("Cancel");
  expect(buttons()).toEqual(["Open PR", "Merge"]);
  expect(merge).not.toHaveBeenCalled();
});

it("asks again when a new commit arrives", async () => {
  const [pr] = await backend.pullRequests(PATH);
  await click("Merge");
  vi.spyOn(backend, "pullRequests").mockResolvedValue([{ ...pr!, commit: "newer" }]);
  await wait(65_000);
  expect(buttons()).toEqual(["Open PR", "Merge"]);
});

it("says why GitHub refused, and reads the PRs again", async () => {
  vi.spyOn(backend, "mergePullRequest").mockRejectedValue("GitHub: not allowed");
  const read = vi.spyOn(backend, "pullRequests");
  await click("Merge");
  await click("Confirm merge");
  expect(row()!.querySelector("[role=alert]")!.textContent).toBe("GitHub: not allowed");
  expect(read).toHaveBeenCalledWith(PATH);
  expect(buttons()).toEqual(["Open PR", "Merge"]);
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
  expect(buttons()).toEqual(["Open PR", "Merging…", "Cancel"]);
  await wait(1_500);
  expect(merge).toHaveBeenCalledOnce();
  expect(row()).toBeUndefined();
  await wait(3_000);
  expect(row()).toBeUndefined();
});
