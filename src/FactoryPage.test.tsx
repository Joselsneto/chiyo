// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY_RECORD, type FactoryRecord, type Run, type Step } from "./domain/factory";
import { drawn } from "./domain/factory-drawing";
import { withBacklogOn, withTask } from "./domain/backlog";
import { withDaily } from "./domain/daily";
import { newRun } from "./domain/factory-run";
import type { FactoryControl } from "./domain/factory-control";
import type { ProjectBoard } from "./domain/types";
import { FactoryPage } from "./FactoryPage";
import { CELL } from "./floorPlan";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const LINE = "Planner>Builder Builder>Reviewer Reviewer-changes>Builder Reviewer-approved>dock";

let root: Root;
let path = "";
let tests = 0;
let record: FactoryRecord;
let update: (next: FactoryRecord) => void;
const save = vi.fn<FactoryControl["save"]>();
const run = vi.fn<FactoryControl["run"]>();
const stop = vi.fn<FactoryControl["stop"]>();
const decide = vi.fn<FactoryControl["decide"]>();
const talk = vi.fn<FactoryControl["talk"]>();
const setDaily = vi.fn<FactoryControl["setDaily"]>();
const addToBacklog = vi.fn<FactoryControl["addToBacklog"]>();
const removeFromBacklog = vi.fn<FactoryControl["removeFromBacklog"]>();
const setBacklogOn = vi.fn<FactoryControl["setBacklogOn"]>();
const backlogActions = { addToBacklog, removeFromBacklog, setBacklogOn };

function Page({ error }: { error: string | null }) {
  const [shown, setShown] = useState(record);
  update = (next) => setShown((record = next));
  const board: ProjectBoard = {
    project: { name: "game", path },
    status: "idle",
    items: [],
    sessions: [],
    lastActivity: null,
    knowsPullRequests: true,
    githubNotice: null,
  };
  return (
    <FactoryPage
      board={board}
      control={{ record: shown, error, save, run, stop, decide, talk, setDaily, ...backlogActions }}
      live={null}
      now={Date.now()}
      agentId={null}
      onBack={() => {}}
      onOpen={() => {}}
      onRead={() => {}}
      onNewSession={() => {}}
    />
  );
}

async function open(start: FactoryRecord, error: string | null = null) {
  record = start;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<Page error={error} />));
}

const withLine = (over: Partial<FactoryRecord> = {}): FactoryRecord => ({
  ...EMPTY_RECORD,
  factory: drawn(LINE),
  ...over,
});

/** A run of the line, with the steps as they are given. */
function running(...steps: (Partial<Step> & Pick<Step, "agentId" | "state">)[]): FactoryRecord {
  const started = newRun({ id: "r1", path }, "Create level", drawn(LINE), undefined, Date.now());
  const [first] = started.steps;
  const run: Run = {
    ...started,
    steps: steps.map((step, index) => ({ ...first!, result: null, id: `s${index}`, ...step })),
  };
  return withLine({ runs: [run] });
}

const button = (label: string) =>
  [...document.querySelectorAll("button")].find((one) => one.textContent === label)!;
const line = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(".nothing li button")].find(
    (one) => one.querySelector("strong")!.textContent === name,
  )!;
const click = (element: HTMLElement) =>
  act(async () => {
    element.click();
    // The focus moves after the screen updates.
    await new Promise((resolve) => setTimeout(resolve));
  });
const machine = (name: string) =>
  [...document.querySelectorAll<HTMLElement>(".machine .body")].find((one) =>
    one.getAttribute("aria-label")!.startsWith(`${name}:`),
  )!;
const names = () => [...document.querySelectorAll(".plate strong")].map((one) => one.textContent);
const field = <T extends HTMLElement>(label: string) =>
  [...document.querySelectorAll("label")]
    .findLast((one) => one.textContent!.startsWith(label))!
    .querySelector<T>("input, textarea, select")!;
const task = () => document.querySelector<HTMLTextAreaElement>(".run textarea")!;
const saved = () => save.mock.lastCall![0];
const sign = () => document.querySelector(".sign")?.textContent;

async function fill(element: HTMLElement, text: string) {
  await act(async () => {
    // React only notices a change made through the original setter.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, text);
    const type = element instanceof HTMLSelectElement ? "change" : "input";
    element.dispatchEvent(new Event(type, { bubbles: true }));
  });
}

const press = (element: HTMLElement, key: string) =>
  act(async () => {
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve));
  });

/** The test environment draws nothing, so the floor starts at 0,0 and a pixel is a pixel. */
async function drag(element: HTMLElement, from: [number, number], to: [number, number]) {
  element.setPointerCapture = () => {};
  const send = (type: string, [clientX, clientY]: [number, number], buttons: number) =>
    act(async () => {
      const init = { clientX, clientY, buttons, button: 0, bubbles: true };
      element.dispatchEvent(new PointerEvent(type, init));
    });
  await send("pointerdown", from, 1);
  await send("pointermove", to, 1);
  await send("pointerup", to, 0);
  await click(element);
}

beforeEach(() => {
  path = `/game-${tests++}`;
  save.mockImplementation(async (factory) => update({ ...record, factory }));
  for (const action of [run, stop, decide, talk, setDaily, ...Object.values(backlogActions)]) {
    action.mockResolvedValue();
  }
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.resetAllMocks();
});

it("goes from nothing to a running line with one click and a task", async () => {
  await open(EMPTY_RECORD);
  await click(line("Build and review"));
  expect(names()).toEqual(["Planner", "Builder", "Reviewer"]);
  expect(saved().belts.map(({ when }) => when)).toEqual([null, null, "changes", "approved"]);
  expect(saved().agents.every(({ instructions }) => instructions.length > 100)).toBe(true);
  expect(document.activeElement).toBe(task());

  await fill(task(), "Create level");
  await act(async () => {
    button("Run").click();
    button("Run").click();
  });
  expect(run.mock.calls).toEqual([["Create level", undefined]]);
});

it("goes back from the wrong line with one click, until something else is done", async () => {
  await open(EMPTY_RECORD);
  await click(line("Fix a bug"));
  expect(names()).toEqual(["Reproducer", "Fixer", "Checker"]);
  expect(document.querySelector(".undo")!.textContent).toBe('Added "Fix a bug".Undo');
  // Not in the way from the task to Run.
  const undo = button("Undo").compareDocumentPosition(task());
  expect(undo & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await click(button("Undo"));
  expect(saved().agents).toEqual([]);
  expect(document.activeElement).toBe(line("Fix a bug"));

  await click(line("Build and review"));
  await press(machine("Planner"), "ArrowDown");
  expect(document.querySelector(".undo")).toBeNull();
});

it("does not offer to undo a line that already ran", async () => {
  await open(EMPTY_RECORD);
  await click(line("Build and review"));
  await fill(task(), "Create level");
  await click(button("Run"));
  expect(document.querySelector(".undo")).toBeNull();
});

it("keeps the task and says why when it does not run", async () => {
  await open(withLine());
  run.mockRejectedValue("Workspace not trusted.");
  await fill(task(), "Create level");
  await click(button("Run"));
  expect(document.querySelector(".run [role=alert]")!.textContent).toBe("Workspace not trusted.");
  expect(task().value).toBe("Create level");
});

it("adds an agent after another, and says what it does", async () => {
  await open(withLine());
  const add = document.querySelector<HTMLElement>("[aria-label='Add an agent after Planner']")!;
  await click(add);
  expect(document.activeElement).toBe(field("Name"));
  await fill(field("Name"), "Tester");
  await fill(field("What it does"), "Test it.");
  await fill(field("Model"), "opus");
  await click(field("Show me its result"));
  const tester = saved().agents.at(-1)!;
  expect(tester).toMatchObject({
    name: "Tester",
    instructions: "Test it.",
    chosen: { model: "opus" },
    needsApproval: true,
  });
  // The cell to the right is taken, so it goes below it.
  expect([tester.x, tester.y]).toEqual([1, 1]);
  expect(saved().belts.at(-1)).toEqual({ from: "Planner", to: tester.id, when: null });
});

it("starts a new agent from a ready one, without losing what the person wrote", async () => {
  await open(withLine());
  await click(document.querySelector<HTMLElement>("[aria-label='Add an agent after Reviewer']")!);
  // A plain one only needs its name, and the ready ones come right after it.
  expect(document.activeElement).toBe(field("Name"));
  const from = () => field<HTMLSelectElement>("Start from");
  const added = () => saved().agents.at(-1)!;
  await fill(from(), "Planner");
  expect(added().name).toBe("Planner 2");
  await fill(from(), "Explainer");
  expect(added().name).toBe("Explainer");
  expect(added().instructions).toContain("Answer the question");

  await fill(field("What it does"), "Answer in Portuguese.");
  expect(from().disabled).toBe(true);
  await fill(field("What it does"), "");
  await fill(field("Name"), "Ana");
  await fill(from(), "Explainer");
  expect(added().name).toBe("Ana");
  await fill(from(), "");
  expect(added().instructions).toBe("");

  // Only for a new one. The others already have what they do.
  await click(machine("Builder"));
  expect(document.querySelector(".panel")!.textContent).not.toContain("Start from");
});

it("connects with the keyboard, for one outcome or out of the factory", async () => {
  await open(withLine());
  await click(machine("Builder"));
  await click(button("Add a delivery"));
  // Not to the Planner, which would close a loop by itself.
  expect(saved().belts.at(-1)).toEqual({ from: "Builder", to: null, when: null });
  expect(document.activeElement).toBe(field("Who"));
  await fill(field("Who"), "Planner");
  await fill(field("Only if it says"), "stuck");
  expect(saved().belts.at(-1)).toEqual({ from: "Builder", to: "Planner", when: "stuck" });
  await click(document.querySelector<HTMLElement>("[aria-label='Remove delivery 2']")!);
  expect(saved().belts).toEqual(drawn(LINE).belts);
});

it("connects by dragging from a machine's exit, once, and never to itself", async () => {
  await open(withLine());
  const exit = () => document.querySelector<HTMLElement>("[data-agent=Planner] .exit")!;
  const inside = (column: number): [number, number] => [72 + CELL.width * (column + 0.5), 100];
  await drag(exit(), inside(0), inside(2));
  expect(saved().belts.at(-1)).toEqual({ from: "Planner", to: "Reviewer", when: null });
  expect(document.querySelector(".panel")!.getAttribute("aria-label")).toBe("Planner");

  save.mockClear();
  await drag(exit(), inside(0), inside(2));
  await drag(exit(), [inside(0)[0] + 70, 100], inside(0));
  await drag(exit(), inside(0), [inside(1)[0], 900]);
  expect(save).not.toHaveBeenCalled();

  await drag(exit(), inside(0), [72 * 2 + CELL.width * 3 - 20, 100]);
  expect(saved().belts.at(-1)).toEqual({ from: "Planner", to: null, when: null });
});

it("moves by dragging and with the arrow keys, and two machines change places", async () => {
  await open(withLine());
  const places = () => saved().agents.map(({ name, x, y }) => `${name} ${x},${y}`);
  await drag(machine("Planner"), [150, 100], [150 + CELL.width, 100]);
  expect(places()).toEqual(["Planner 1,0", "Builder 0,0", "Reviewer 2,0"]);
  // A drag does not open what was dragged.
  expect(document.querySelector(".panel")).toBeNull();
  await press(machine("Planner"), "ArrowDown");
  expect(places()[0]).toBe("Planner 1,1");

  // Far outside, it stays within reach.
  await drag(machine("Planner"), [400, 300], [9_000, 9_000]);
  expect(places()[0]).toBe("Planner 3,1");
  await drag(machine("Planner"), [400, 300], [-9_000, -9_000]);
  expect(places()).toEqual(["Planner 0,0", "Builder 3,1", "Reviewer 2,0"]);
});

it("puts back what is being dragged with Esc", async () => {
  await open(withLine());
  const planner = machine("Planner");
  planner.setPointerCapture = () => {};
  const send = (type: string, clientX: number) =>
    act(async () => {
      const init = { clientX, clientY: 100, buttons: 1, button: 0, bubbles: true };
      planner.dispatchEvent(new PointerEvent(type, init));
    });
  await send("pointerdown", 150);
  await send("pointermove", 150 + CELL.width);
  await press(document.body, "Escape");
  await send("pointerup", 150 + CELL.width);
  expect(save).not.toHaveBeenCalled();
});

it("takes back a removed agent with its belts, and keeps the focus in the page", async () => {
  await open(withLine());
  await click(machine("Builder"));
  await click(button("Remove this agent"));
  expect(names()).toEqual(["Planner", "Reviewer"]);
  expect(saved().belts).toHaveLength(1);
  expect(document.activeElement).toBe(button("Undo"));
  await click(button("Undo"));
  expect(saved()).toEqual(drawn(LINE));
  expect(document.activeElement).toBe(machine("Builder"));
});

it("closes the panel with Esc and goes back to the machine", async () => {
  await open(withLine());
  await click(machine("Builder"));
  await press(field("What it does"), "Escape");
  expect(document.querySelector(".panel")).toBeNull();
  expect(document.activeElement).toBe(machine("Builder"));
});

it("does not lose a change that could not be saved", async () => {
  await open(withLine());
  save.mockRejectedValue("The disk is full.");
  await click(machine("Builder"));
  await fill(field("What it does"), "Build it well.");
  expect(document.querySelector(".offer .error")!.textContent).toContain("The disk is full.");
  await fill(task(), "Create level");
  await click(button("Run"));
  expect(run).not.toHaveBeenCalled();

  await act(async () => root.unmount());
  await open(withLine());
  expect(document.querySelector(".offer .error")!.textContent).toContain("The disk is full.");
  await click(machine("Builder"));
  expect(field<HTMLTextAreaElement>("What it does").value).toBe("Build it well.");

  await act(async () => root.unmount());
  save.mockImplementation(async (factory) => update({ ...record, factory }));
  await open(withLine());
  expect(document.querySelector(".offer .error")).toBeNull();
  expect(record.factory.agents[1]!.instructions).toBe("Build it well.");
});

it("shows what another Chiyo changed after this one saved, and builds on it", async () => {
  await open(withLine());
  await press(machine("Planner"), "ArrowDown");
  const elsewhere = drawn("Scout>Writer");
  await act(async () => update({ ...record, factory: elsewhere }));
  expect(names()).toEqual(["Scout", "Writer"]);
  await press(machine("Scout"), "ArrowDown");
  expect(saved().agents.map(({ name, y }) => `${name} ${y}`)).toEqual(["Scout 1", "Writer 0"]);
});

it("approves a result only once, and says where it goes", async () => {
  await open(running({ agentId: "Planner", state: "approval", result: "The plan" }));
  expect(sign()).toBe("Look at the result");
  await click(button("Look at the result"));
  expect(document.querySelector(".panel .result")!.textContent).toBe("The plan");
  await act(async () => {
    button("Pass it on to Builder").click();
    button("Pass it on to Builder").click();
  });
  expect(decide.mock.calls).toEqual([["s0", { kind: "pass", outcome: null }]]);
});

it("shows the new result, and why nothing moved on, when it changed under the click", async () => {
  await open(running({ agentId: "Planner", state: "approval", result: "The plan" }));
  await click(button("Look at the result"));
  let refuse: (reason: string) => void;
  decide.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
  const pass = button("Pass it on to Builder") as HTMLButtonElement;
  await click(pass);
  expect(pass.disabled).toBe(true);

  const [last] = record.runs;
  const steps = [{ ...last!.steps[0]!, result: "Another plan" }];
  await act(async () => {
    update({ ...record, runs: [{ ...last!, steps }] });
    refuse("It has a new result. Look at it before you pass it on.");
    await new Promise((resolve) => setTimeout(resolve));
  });
  expect(document.querySelector(".panel .result")!.textContent).toBe("Another plan");
  expect(document.querySelector(".panel [role=alert]")!.textContent).toContain("a new result");
  expect(pass.disabled).toBe(false);
  expect(document.activeElement).toBe(document.querySelector(".panel"));
});

it("no longer says that an agent went back to work once it ends", async () => {
  await open(running({ agentId: "Planner", state: "approval", result: "The plan" }));
  const [last] = record.runs;
  const become = (change: Partial<Step>) =>
    update({ ...record, runs: [{ ...last!, steps: [{ ...last!.steps[0]!, ...change }] }] });
  decide.mockImplementation(async () => {
    become({ state: "working" });
    throw "It went back to work. Pass it on when it ends.";
  });
  await click(button("Look at the result"));
  await click(button("Pass it on to Builder"));
  const refusal = () => document.querySelector(".panel [role=alert]")?.textContent;
  expect(refusal()).toContain("It went back to work");

  await act(async () => become({ state: "approval", result: "Another plan" }));
  expect(button("Pass it on to Builder")).toBeDefined();
  expect(refusal()).toBeUndefined();
});

it("chooses an outcome when the agent did not say one", async () => {
  await open(running({ agentId: "Reviewer", state: "choice", result: "Hard to say" }));
  await click(machine("Reviewer"));
  await click(button("approved: finish the run"));
  await click(button("changes: to Builder"));
  await click(button("Try again"));
  expect(decide.mock.calls.map(([, decision]) => decision)).toEqual([
    { kind: "pass", outcome: "approved" },
    { kind: "pass", outcome: "changes" },
    { kind: "retry" },
  ]);
});

it("shows why an agent failed, and why a decision was refused", async () => {
  await open(running({ agentId: "Builder", state: "failed", error: "It went quiet." }));
  decide.mockRejectedValue("This agent is no longer waiting for you.");
  await click(button("See what happened"));
  expect(document.querySelector(".panel .error")!.textContent).toBe("It went quiet.");
  // Nobody else is working, so there is nothing to go on with.
  await click(button("End the run here"));
  expect(document.querySelector(".panel [role=alert]")!.textContent).toBe(
    "This agent is no longer waiting for you.",
  );
});

it("only changes the next run while one goes on, and asks before stopping it", async () => {
  await open(running({ agentId: "Planner", state: "working" }));
  expect(document.querySelector(".now")!.textContent).toContain("Planner is working");
  expect(document.querySelector(".exit")).toBeNull();
  await press(machine("Planner"), "ArrowDown");
  expect(save).not.toHaveBeenCalled();

  await click(button("Edit for the next run"));
  expect(document.querySelectorAll(".exit")).toHaveLength(3);
  await click(button("Back to the run"));

  await click(button("Stop"));
  expect(stop).not.toHaveBeenCalled();
  await click(button("Keep going"));
  expect(document.activeElement).toBe(button("Stop"));
  await click(button("Stop"));
  await click(button("Stop it"));
  expect(stop).toHaveBeenCalledOnce();
});

it("does not say that a skipped or stopped agent is done", async () => {
  await open(running({ agentId: "Planner", state: "done" }, { agentId: "Builder", state: "working" }));
  expect(machine("Planner").getAttribute("aria-label")).toBe("Planner: Skipped");
  const [last] = record.runs;
  await act(async () =>
    update({ ...record, runs: [{ ...last!, endedAt: Date.now(), stopped: true }] }),
  );
  expect(machine("Builder").getAttribute("aria-label")).toBe("Builder: Stopped");
});

it("says where the work is when it is not in the project's own folder", async () => {
  const shipped = { state: "done", result: "Done" } as const;
  const inFolder = running({ agentId: "Planner", ...shipped, cwd: path, branch: "main" });
  const ended = (start: FactoryRecord): FactoryRecord => ({
    ...start,
    runs: start.runs.map((one) => ({ ...one, endedAt: Date.now() })),
  });
  await open(ended(inFolder));
  expect(button("See the result")).toBeDefined();
  expect(document.querySelector(".last")!.textContent).not.toContain("branch");

  await act(async () =>
    update(
      ended(
        running(
          { agentId: "Builder", ...shipped, cwd: `${path}/a`, branch: "levels" },
          { agentId: "Reviewer", ...shipped, cwd: `${path}/b`, branch: "sounds" },
        ),
      ),
    ),
  );
  expect(document.querySelector(".last")!.textContent).toContain(
    "The work is on the branches levels and sounds",
  );
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await click(button("Copy the names"));
  expect(copy).toHaveBeenCalledWith("levels sounds");
});

it("talks to one agent alone", async () => {
  await open(withLine());
  await click(machine("Builder"));
  await fill(document.querySelector<HTMLElement>(".panel form textarea")!, "What is missing?");
  await click(button("Send"));
  expect(talk.mock.calls).toEqual([["Builder", "What is missing?"]]);
});

it("does not offer to start over a factory that could not be read", async () => {
  await open(EMPTY_RECORD, "The file is broken.");
  expect(document.querySelector("[role=alert]")!.textContent).toBe("The file is broken.");
  expect(document.querySelector(".nothing")).toBeNull();
});

it("says until when a usage limit holds the run, and still lets the person decide", async () => {
  const resumesAt = Date.now() + 60_000;
  const error = "You've hit your 5-hour limit";
  await open(
    running(
      { agentId: "Planner", state: "done", result: "The plan" },
      { agentId: "Builder", state: "paused", resumesAt, error },
    ),
  );
  expect(document.querySelector(".now")!.textContent).toMatch(/Paused by the usage limit until .*\d\d:\d\d/);
  await click(machine("Builder"));
  const panel = document.querySelector(".panel")!;
  expect(panel.querySelector(".status")!.textContent).toMatch(/^Paused until /);
  expect(panel.textContent).toContain(error);
  await click(button("Try again"));
  expect(decide).toHaveBeenCalledWith("s1", { kind: "retry" });
});

const every = () => document.querySelector(".daily")!;
const EVERY = { task: "Look for upkeep", time: "08:30", on: true };
const dailyTask = () => every().querySelector<HTMLTextAreaElement>("textarea")!;

it("starts every day what the person writes, and says when that is and what it needs", async () => {
  setDaily.mockImplementation(async (daily) => update(withDaily(record, daily, Date.now())));
  await open(withLine());
  expect(every().querySelector("summary")!.textContent).toBe("Start every day at a set time Off");
  expect(every().textContent).toContain("Chiyo has to be open");
  expect(button("Turn on").disabled).toBe(true);
  await fill(dailyTask(), "Look for upkeep");
  await fill(every().querySelector("input")!, "08:30");
  await click(button("Turn on"));
  expect(setDaily.mock.lastCall).toEqual([EVERY]);
  expect(every().querySelector("summary")!.textContent).toMatch(
    /^Every day at 08:30 Next start: .*08:30, if Chiyo is open$/,
  );
  expect(document.activeElement).toBe(dailyTask());
  expect(button("Save").disabled).toBe(true);

  await click(button("Turn off"));
  expect(record.daily).toMatchObject({ ...EVERY, on: false });
  expect(document.activeElement).toBe(dailyTask());
  expect(dailyTask().value).toBe("Look for upkeep");
});

it("says why it cannot start by itself, before turning it on and after a change", async () => {
  await open(withLine({ factory: drawn("A>B B>A") }));
  await fill(dailyTask(), "Look for upkeep");
  expect(every().textContent).toContain("Every agent is in a loop");
  expect(button("Turn on").disabled).toBe(true);
  await act(async () => update({ ...withDaily(withLine(), EVERY, Date.now()), factory: EMPTY_RECORD.factory }));
  expect(every().querySelector("[data-status=problem]")!.textContent).toBe(
    "It cannot start. Add an agent first.",
  );
});

it("starts by itself only a factory that was saved, and can be turned off without that", async () => {
  await open(withDaily(withLine(), EVERY, Date.now()));
  save.mockRejectedValue("The disk is full");
  await press(machine("Planner"), "ArrowDown");
  await fill(dailyTask(), "Another");
  await click(button("Save"));
  expect(every().querySelector("[role=alert]")!.textContent).toBe("The disk is full");
  expect(setDaily).not.toHaveBeenCalled();
  await click(button("Turn off"));
  expect(setDaily.mock.lastCall![0]).toMatchObject({ ...EVERY, on: false });
});

it("keeps what was written and says why when it could not be turned on", async () => {
  await open(withLine());
  setDaily.mockRejectedValue("The disk is full");
  await fill(dailyTask(), "Look for upkeep");
  await click(button("Turn on"));
  expect(every().querySelector("[role=alert]")!.textContent).toBe("The disk is full");
  expect(dailyTask().value).toBe("Look for upkeep");
});

it("says what started by itself, and what did not", async () => {
  const byItself = running({ agentId: "Planner", state: "working" });
  await open({ ...byItself, runs: [{ ...byItself.runs[0]!, byItself: true }] });
  expect(every().textContent).toMatch(/Started by itself \(.+\): Create level$/);
  expect(document.querySelector("[aria-labelledby=log-title]")!.textContent).toContain("Started by itself");
  const { daily } = withDaily(withLine(), EVERY, Date.now());
  const missed = { at: Date.now(), why: "The last task was still going on." };
  await act(async () => update(withLine({ daily: { ...daily!, missed } })));
  expect(every().textContent).toMatch(/Did not start by itself \(.+\)\. The last task was still going on\.$/);
});

it("shows what each step and the run spent, and when that is not all of it", async () => {
  const done = { state: "done", result: "Done", startedAt: 1, endedAt: 2 } as const;
  const steps = [
    { ...done, agentId: "Planner", tokens: 84_000 },
    { ...done, agentId: "Builder", tokens: 120_500 },
  ];
  const ended = (...all: Parameters<typeof running>): FactoryRecord => {
    const before = running(...all);
    return { ...before, runs: before.runs.map((one) => ({ ...one, endedAt: 3 })) };
  };
  await open(ended(...steps));
  const log = () => document.querySelector(".beside section")!.textContent;
  expect(log()).toContain("84k tokens");
  expect(log()).toContain("204k tokens in all");
  expect(log()).not.toContain("At least");
  await act(async () => update(ended(...steps, { ...done, agentId: "Reviewer" })));
  expect(log()).toContain("At least 204k tokens in all");
  await act(async () => update(ended({ ...done, agentId: "Planner" })));
  expect(log()).not.toContain("tokens");
});

it("an agent that did not start at the ceiling asks to go on, without a problem", async () => {
  const error = "The agents already worked 20 times in this run.";
  await open(running({ agentId: "Builder", state: "failed", startedAt: null, atCeiling: true, error }));
  expect(document.body.textContent).toContain("Builder is waiting for you");
  expect(document.body.textContent).not.toContain("problem");
  await click(button("Asks to go on"));
  expect(document.querySelector(".panel .error")).toBeNull();
  expect(button("Try again")).toBeUndefined();
  await click(button("Go on"));
  expect(decide).toHaveBeenCalledWith("s0", { kind: "retry" });
});

it("shows back the time that it understood, and refuses what is not one", async () => {
  setDaily.mockImplementation(async (daily) => update(withDaily(record, daily, Date.now())));
  await open(withLine());
  await fill(dailyTask(), "Look for upkeep");
  const time = field<HTMLInputElement>("At");
  await act(async () => time.focus());
  await fill(time, "745");
  expect(time.value).toBe("745");
  await act(async () => dailyTask().focus());
  expect(time.value).toBe("07:45");

  await act(async () => time.focus());
  await fill(time, "2500");
  await click(button("Turn on"));
  expect(every().querySelector("[role=alert]")!.textContent).toBe("Write a time such as 07:45.");
  expect(document.activeElement).toBe(time);
  expect(record.daily).toBeUndefined();

  // Without leaving the field, as with Enter.
  await fill(time, "18h30");
  expect(every().querySelector("[role=alert]")).toBeNull();
  await act(async () => every().querySelector("form")!.requestSubmit());
  expect(record.daily).toMatchObject({ time: "18:30", on: true });
  expect(time.value).toBe("18:30");
  expect(every().querySelector("summary")!.textContent).toContain("Every day at 18:30");
});

it("shows an agent's failure even when more work already waits for it", async () => {
  await open(
    running(
      { agentId: "Builder", state: "failed", error: "It ended without an answer." },
      { agentId: "Reviewer", state: "done", result: "Outcome: changes" },
      { agentId: "Builder", state: "ready", startedAt: null },
    ),
  );
  expect(document.body.textContent).toContain("Builder has a problem");
  await click(button("See what happened"));
  await click(button("Try again"));
  expect(decide).toHaveBeenCalledExactlyOnceWith("s0", { kind: "retry" });
});

it("shows an agent's failure even while it works on something from before", async () => {
  const error = "It already worked 3 times in this run.";
  for (const state of ["working", "paused"] as const) {
    await open(
      running({ agentId: "Builder", state }, { agentId: "Builder", state: "failed", startedAt: null, error }),
    );
    expect(document.body.textContent).toContain("Builder has a problem");
    await click(button("See what happened"));
    await click(button("Go on without it"));
    expect(decide).toHaveBeenLastCalledWith("s1", { kind: "pass", outcome: null });
    await act(async () => root.unmount());
    document.body.replaceChildren();
  }
});

it("shows an agent at work even when more work already waits for it", async () => {
  await open(
    running({ agentId: "Builder", state: "working" }, { agentId: "Builder", state: "ready", startedAt: null }),
  );
  expect(machine("Builder").getAttribute("aria-label")).toContain("Working");
});

const backlog = () => document.querySelector<HTMLElement>(".backlog")!;
const newTask = () => backlog().querySelector("textarea")!;
const backlogSays = () => backlog().querySelector("summary")!.textContent;
const withTasks = (start: FactoryRecord, ...tasks: string[]) =>
  tasks.reduce((next, task) => withTask(next, task, task), start);

it("adds tasks to the backlog one after the other, and starts it with one click", async () => {
  addToBacklog.mockImplementation(async (task) => update(withTask(record, task, task)));
  setBacklogOn.mockImplementation(async () => update(withBacklogOn(record)));
  await open(withLine());
  expect(backlogSays()).toBe("Backlog Empty");
  expect(button("Start the backlog")).toBeUndefined();
  for (const text of ["Level one", "Level two"]) {
    await fill(newTask(), text);
    await click(button("Add"));
    expect(newTask().value).toBe("");
    expect(document.activeElement).toBe(newTask());
  }
  expect([...backlog().querySelectorAll("li p")].map((one) => one.textContent)).toEqual([
    "Level one",
    "Level two",
  ]);
  expect(backlogSays()).toBe("Backlog: 2 tasks Not started");
  await click(button("Start the backlog"));
  expect(setBacklogOn.mock.lastCall).toEqual([true]);
  expect(button("Pause the backlog").disabled).toBe(false);
});

it("takes tasks during a run, and says that stopping it pauses the backlog", async () => {
  const going = running({ agentId: "Planner", state: "working" });
  await open(withTasks(going, "Level two"));
  expect(button("Start after this task").disabled).toBe(false);
  await act(async () => update(withBacklogOn(record)));
  expect(backlogSays()).toBe("Backlog: 1 task The next one starts when this task ends");
  await click(button("Stop"));
  expect(document.querySelector(".stop")!.textContent).toContain("The backlog is paused too.");
});

it("removes a task from the backlog, keeps the focus in the page, and says why it could not", async () => {
  await open(withTasks(withLine(), "Level one", "Level two"));
  const remove = (name: string) =>
    document.querySelector<HTMLElement>(`[aria-label="Remove ${name}"]`)!;
  await click(remove("Level one"));
  expect(removeFromBacklog.mock.lastCall).toEqual(["Level one"]);
  expect(document.activeElement).toBe(newTask());
  removeFromBacklog.mockRejectedValue("This task is no longer in the backlog.");
  await click(remove("Level two"));
  expect(backlog().querySelector("[role=alert]")!.textContent).toContain("no longer in the backlog");
});

it("says why the backlog cannot start, and lets it be paused even then", async () => {
  await open(withTasks(withLine({ factory: drawn("A>B B>A") }), "Level one"));
  expect(backlogSays()).toContain("It cannot start. Every agent is in a loop");
  expect(button("Start the backlog").disabled).toBe(true);
  await act(async () => update({ ...record, backlog: { ...record.backlog!, on: true } }));
  save.mockRejectedValue("The disk is full");
  await click(button("Pause the backlog"));
  expect(setBacklogOn.mock.lastCall).toEqual([false]);
});
