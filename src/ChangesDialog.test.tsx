// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi, type Mock } from "vitest";
import { App } from "./App";
import { backend } from "./backend";
import type { FileChange, PullRequest } from "./domain/types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PATH = "/game";
const file = (path: string, over: Partial<FileChange> = {}): FileChange => ({
  path,
  note: null,
  counts: { additions: 1, deletions: 1 },
  patch: "@@ -1 +1 @@\n-old\n+<img src=x>",
  ...over,
});

let root: Root;
let pr: PullRequest;
let changes: Mock<typeof backend.changes>;

const dialog = () => document.querySelector("dialog");
const text = () => dialog()!.textContent;
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((one) => one.textContent === label)!;
const click = (label: string) => act(async () => button(label).click());
const files = () => [...dialog()!.querySelectorAll("summary")].map((one) => one.textContent);
const commitsRead = () => changes.mock.calls.map(([, { commit }]) => commit);
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  vi.useFakeTimers();
  pr = {
    number: 7,
    title: "fix: login",
    url: "https://github.com/a/b/pull/7",
    isDraft: false,
    hasConflict: false,
    checks: "green",
    verification: "none",
    commit: "0514bb7824",
    base: "523469f",
    changedFiles: 2,
    additions: 2,
    deletions: 2,
    updatedAt: Date.now(),
  };
  vi.spyOn(backend, "listProjects").mockResolvedValue([{ name: "game", path: PATH }]);
  vi.spyOn(backend, "sessions").mockResolvedValue([]);
  vi.spyOn(backend, "pullRequests").mockImplementation(async () => [pr]);
  changes = vi.spyOn(backend, "changes").mockResolvedValue([file("a.ts"), file("b.ts")]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<App />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("reads only when asked, and draws the lines of a file only when it is opened", async () => {
  await pass(130_000);
  expect(changes).not.toHaveBeenCalled();
  await click("Changes");
  expect(files()).toEqual(["a.ts +1−1", "b.ts +1−1"]);
  expect(text()).not.toContain("missing");
  expect(dialog()!.querySelector(".lines")).toBeNull();

  await act(async () => {
    const [details] = dialog()!.querySelectorAll("details");
    details!.open = true;
    details!.dispatchEvent(new Event("toggle"));
  });
  const lines = [...dialog()!.querySelectorAll(".lines > div")].map((one) => one.textContent);
  expect(lines).toEqual(["1−old", "1+<img src=x>"]);
  expect(dialog()!.querySelector("img")).toBeNull();
  await pass(130_000);
  expect(changes).toHaveBeenCalledOnce();
});

it("shows the commit that Merge uses", async () => {
  const merge = vi.spyOn(backend, "mergePullRequest").mockResolvedValue();
  await click("Changes");
  await click("Close");
  expect(dialog()).toBeNull();
  await click("Merge");
  await click("Confirm merge");
  expect(changes.mock.lastCall).toEqual(merge.mock.lastCall);
  expect(commitsRead()).toEqual(["0514bb7824"]);
});

it("keeps what it shows when another commit arrives, and offers to read it", async () => {
  await click("Changes");
  expect(text()).not.toContain("newer commit");
  // It also leaves the list of what is waiting, because its CI starts again.
  pr = { ...pr, commit: "newer", checks: "running", changedFiles: 1, additions: 1, deletions: 1 };
  await pass(65_000);
  expect(text()).toContain("newer commit");
  expect(text()).toContain("commit 0514bb7");
  expect(files()).toHaveLength(2);
  expect(commitsRead()).toEqual(["0514bb7824"]);

  changes.mockResolvedValue([file("c.ts")]);
  await click("Show the newer one");
  expect(commitsRead()).toEqual(["0514bb7824", "newer"]);
  expect(files()).toEqual(["c.ts +1−1"]);
  expect(text()).not.toContain("newer commit");

  // Gone from the board, such as when it was merged.
  vi.mocked(backend.pullRequests).mockResolvedValue([]);
  await pass(65_000);
  expect(files()).toEqual(["c.ts +1−1"]);
  expect(text()).not.toContain("newer commit");
});

it("does not leave the files of the old commit there when the newer one cannot be read", async () => {
  await click("Changes");
  pr = { ...pr, commit: "newer" };
  await pass(65_000);
  changes.mockRejectedValueOnce("GitHub: Not Found (HTTP 404)");
  button("Show the newer one").focus();
  await click("Show the newer one");
  expect(text()).toContain("commit newer");
  expect(files()).toEqual([]);
  // The button is gone, and the keyboard goes on from the list.
  expect(document.activeElement!.getAttribute("aria-label")).toBe("Changed files");
});

it("says when GitHub left out what changed in a file", async () => {
  pr = { ...pr, deletions: 500 };
  await pass(65_000);
  changes.mockResolvedValue([file("a.ts"), file("b.ts", { counts: null, patch: null })]);
  await click("Changes");
  expect(text()).toContain("500 of the 502 changed lines are missing");
  expect(files()).toEqual(["a.ts +1−1", "b.ts not sent"]);
});

it("says how many files are missing", async () => {
  pr = { ...pr, changedFiles: 1_284 };
  await pass(65_000);
  await click("Changes");
  expect(text()).toContain("1282 of the 1284 files are missing");
});

it("says why GitHub failed, and tries again", async () => {
  changes.mockRejectedValueOnce("GitHub: Not Found (HTTP 404)");
  await click("Changes");
  expect(dialog()!.querySelector("[role=alert]")!.textContent).toContain("Not Found (HTTP 404)");
  expect(text()).not.toContain("changes no files");
  expect(text()).not.toContain("are missing");
  await click("Try again");
  expect(dialog()!.querySelector("[role=alert]")).toBeNull();
  expect(files()).toHaveLength(2);
});
