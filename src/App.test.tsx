// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App";
import { backend } from "./backend";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;

const card = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(".card")].find(
    (element) => element.querySelector("h3")?.textContent === name,
  )!;
const toggle = (name: string) => card(name).querySelector<HTMLButtonElement>("[aria-expanded]")!;
const isExpanded = (name: string) => toggle(name).getAttribute("aria-expanded") === "true";
const button = (label: string) =>
  [...document.querySelectorAll("button")].find((one) => one.textContent === label)!;
const click = (element: HTMLElement) => act(async () => element.click());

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

it("expands to show the sessions the board hides, and collapses again", async () => {
  const history = vi.spyOn(backend, "history");
  const before = card("plant-catalog").textContent;
  const waiting = document.querySelector(".waiting")!.textContent;
  expect(history).not.toHaveBeenCalled();
  expect(before).not.toContain("Filter plants by light and watering");

  await click(toggle("plant-catalog"));
  const region = document.getElementById(
    toggle("plant-catalog").getAttribute("aria-controls")!,
  )!;
  expect([...region.querySelectorAll("h4, .item-title")].map((el) => el.textContent)).toEqual([
    "Running",
    "Fix photos that vanish when the screen rotates",
    "Ran before",
    "Filter plants by light and watering",
    "Write the plant card",
    "Import the seed list",
    "Choose where to keep the photos",
  ]);
  expect(region.textContent).toContain("There are older ones");
  expect(card("plant-catalog").querySelector(".status")!.textContent).toBe("Waiting for you");
  expect(document.querySelector(".waiting")!.textContent).toBe(waiting);

  await click(toggle("plant-catalog"));
  expect(card("plant-catalog").textContent).toBe(before);
});

it("stays expanded when the board refreshes, without reading the history again", async () => {
  const history = vi.spyOn(backend, "history");
  const sessions = vi.spyOn(backend, "sessions");
  await click(toggle("plant-catalog"));
  await act(() => vi.advanceTimersByTimeAsync(11_000));
  expect(sessions).toHaveBeenCalled();
  expect(isExpanded("plant-catalog")).toBe(true);
  expect(history).toHaveBeenCalledOnce();
});

it("the card's buttons and links do not expand it", async () => {
  const openUrl = vi.spyOn(backend, "openUrl").mockResolvedValue();
  const inside = card("plant-catalog").querySelectorAll<HTMLButtonElement>(
    "button:not([aria-expanded])",
  );
  const [link, session, factory, newSession, remove] = inside;
  expect(inside).toHaveLength(5);

  await click(link!);
  expect(openUrl).toHaveBeenCalledOnce();
  await click(session!);
  expect(document.querySelector("dialog.session")).not.toBeNull();
  await click(document.querySelector<HTMLButtonElement>("dialog .heading button")!);
  await click(factory!);
  await click(button("Back"));
  await click(newSession!);
  expect(document.querySelector("dialog")).not.toBeNull();
  const removeProject = vi.spyOn(backend, "removeProject").mockImplementation(backend.listProjects);
  await click(remove!);
  expect(removeProject).toHaveBeenCalledOnce();

  expect(isExpanded("plant-catalog")).toBe(false);
});

it("says so when a project has no sessions", async () => {
  await click(toggle("caption-generator"));
  expect(card("caption-generator").textContent).toContain("No sessions in this project yet");
});

it("still lists the board's sessions when the history cannot be read", async () => {
  vi.spyOn(backend, "history").mockRejectedValue("gone");
  await click(toggle("workshop-site"));
  expect(card("workshop-site").textContent).toContain("Translate the opening hours");
  expect(card("workshop-site").textContent).toContain("Could not read the earlier sessions");
});

it("opens a project's factory, and finds the board as it was when going back", async () => {
  await click(toggle("tide-clock"));
  await click(document.querySelector<HTMLElement>("[aria-label='Factory of tide-clock']")!);
  expect(document.querySelector(".factory h1")!.textContent).toBe("tide-clock");
  expect(card("tide-clock").closest("[hidden]")).not.toBeNull();

  await click(button("Back"));
  expect(card("tide-clock").closest("[hidden]")).toBeNull();
  expect(isExpanded("tide-clock")).toBe(true);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Factory of tide-clock");
});

it("opens the agent that waits for the person, from the list of what is waiting", async () => {
  const open = document.querySelector<HTMLElement>(".waiting [aria-label^='Open Reviewer']")!;
  await click(open);
  expect(document.querySelector(".panel")!.getAttribute("aria-label")).toBe("Reviewer");
  expect(document.querySelector(".panel .status")!.textContent).toBe("Choose where it goes");
});

it("does not put a comma after the period of an agent's error", () => {
  const reasons = [...document.querySelectorAll(".waiting .reason")].map((one) => one.textContent);
  expect(reasons).toContainEqual(
    expect.stringMatching(/^Could not finish: The API is overloaded, \d+ min ago$/),
  );
});

it("says on a project's card what started by itself, and what did not", async () => {
  expect(card("lighthouse-puzzle").textContent).toMatch(
    /Did not start by itself \(.+\)\. The last task was still going on\./,
  );
  expect(card("plant-catalog").textContent).not.toContain("by itself");
  await act(() => vi.advanceTimersByTimeAsync(95_000));
  expect(card("plant-catalog").textContent).toMatch(/Started by itself \(.+\): Look for small upkeep/);
});

it("shows what is left of the usage limits, and reads it less often than the board", async () => {
  const shown = () => document.querySelector(".limits")?.textContent ?? null;
  expect(shown()).toMatch(/^Claude Code5 hours62% left, renews .*\d\d:\d\dWeek18% left, renews .+$/);
  expect(document.querySelector(".limits .low")!.textContent).toContain("Week");

  const limit = { name: "Week", percentLeft: 90, renewsAt: Date.now() + 8 * 60_000 };
  const limits = vi.spyOn(backend, "limits").mockResolvedValue([limit]);
  await act(() => vi.advanceTimersByTimeAsync(4 * 60_000));
  expect(limits).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(70_000));
  expect(limits).toHaveBeenCalledOnce();
  expect(shown()).toContain("90% left");

  // Renewed, and not read again yet.
  await act(() => vi.advanceTimersByTimeAsync(3 * 60_000));
  expect(limits).toHaveBeenCalledOnce();
  expect(shown()).toBeNull();

  limits.mockResolvedValue([{ ...limit, percentLeft: 100, renewsAt: null }]);
  await click(button("Refresh"));
  expect(shown()).toBe("Claude CodeWeek100% left");
});

it("does not ask for the usage limits while nobody sees the window", async () => {
  const limits = vi.spyOn(backend, "limits");
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  await act(() => vi.advanceTimersByTimeAsync(20 * 60_000));
  expect(limits).not.toHaveBeenCalled();
  visibility.mockReturnValue("visible");
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(limits).toHaveBeenCalledOnce();
});

it("does not hold the board back while the usage limits take long to arrive", async () => {
  vi.spyOn(backend, "limits").mockReturnValue(new Promise(() => {}));
  const sessions = vi.spyOn(backend, "sessions");
  await click(button("Refresh"));
  expect(sessions).toHaveBeenCalled();
});
