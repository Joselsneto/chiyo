import { EMPTY_RECORD, type Agent, type Belt, type FactoryRecord } from "./domain/factory";
import { promptFor } from "./domain/factory-prompt";
import { advance, newRun, started } from "./domain/factory-run";
import { timeOfDay } from "./domain/time";
import { toTitle } from "./domain/title";
import type { Message, Session } from "./domain/types";

/** Agents that work by the clock, and factories for them, moved by the same rules as the real ones. */

const MINUTE = 60_000;
const SHORTEST_MS = 7_000;

interface DemoSession {
  id: string;
  project: string;
  cwd: string;
  branch: string | null;
  title: string;
  said: Pick<Message, "from" | "text" | "endsTurn">[];
  /** What it will say, and when. Null once it was said. */
  next: { text: string; at: number } | null;
  limit?: Session["limit"];
  lastActivity: number;
}

const sessions = new Map<string, DemoSession>();

function beginSession(project: string, folder: string, prompt: string, now: number): DemoSession {
  // All of the same length, because a session is found by the beginning of its id.
  const id = `demo-${`${sessions.size + 1}`.padStart(4, "0")}`;
  const isNewFolder = folder === project && !/plan|watch|scout/i.test(prompt.split(":")[0] ?? "");
  const worktree = folder.split("/.claude/worktrees/")[1];
  const name = isNewFolder ? id : worktree;
  const session: DemoSession = {
    id,
    project,
    cwd: name ? `${project}/.claude/worktrees/${name}` : project,
    branch: name ? `worktree-${name}` : "main",
    title: toTitle(prompt),
    said: [],
    next: null,
    lastActivity: now,
  };
  sessions.set(id, session);
  ask(session, prompt, answerTo(prompt), now);
  return session;
}

function ask(session: DemoSession, prompt: string, text: string, now: number) {
  session.said.push(
    { from: "person", text: prompt },
    { from: "action", text: "Read: README.md" },
    { from: "action", text: "Bash: pnpm test" },
  );
  // So that agents that start together do not end together.
  session.next = { text, at: now + SHORTEST_MS + (sessions.size % 4) * 3_000 };
  session.limit = undefined;
  session.lastActivity = now;
}

function endTurn(session: DemoSession, text: string, now: number, isAnswer = true) {
  session.said.push({ from: "agent", text, ...(isAnswer && { endsTurn: true }) });
  session.next = null;
  session.lastActivity = now;
}

function toSession(one: DemoSession): Session {
  if (one.next && Date.now() >= one.next.at) endTurn(one, one.next.text, one.next.at);
  return {
    id: one.id,
    provider: "Claude Code",
    state: one.next ? "working" : one.limit ? "question" : "finished",
    title: one.title,
    branch: one.branch,
    cwd: one.cwd,
    lastActivity: one.lastActivity,
    limit: one.limit,
    resumeCommand: `cd '${one.cwd}' && claude --resume example`,
    reply: one.next ? "working" : { id: one.id, cwd: one.cwd },
    transcript: { format: "claude-code", file: one.id },
  };
}

/** More at each turn, and not the same for everybody. */
function tokensOf(id: string): number {
  const turns = (sessions.get(id)?.said ?? []).filter(({ from }) => from === "person").length;
  return turns * (38_000 + ((Number(id.split("-")[1]) * 23) % 97) * 1_000);
}

/** The first time it finds something to fix, and the second time it does not. */
function answerTo(
  prompt: string,
  isFirstTime = !prompt.includes("## Your own result"),
): string {
  const outcomes = [...prompt.matchAll(/`Outcome: ([^`]+)`/g)].map((match) => match[1]);
  const outcome = isFirstTime ? outcomes[0] : outcomes.at(-1);
  return [
    isFirstTime
      ? "My part is done. I kept it small, and the tests pass."
      : "I went through it again. What was missing is there now, and the tests pass.",
    "- 3 files changed\n- 2 tests added",
    ...(outcome ? [`Outcome: ${outcome}`] : []),
  ].join("\n\n");
}

export const demoSessions = {
  of: (project: string) =>
    [...sessions.values()].filter((one) => one.project === project).map(toSession),
  said: (id: string) => sessions.get(id)?.said,
  tokens: tokensOf,
  /** The id of the new session. */
  start: (project: string, folder: string, prompt: string) =>
    beginSession(project, folder, prompt, Date.now()).id,
  /** False if it is not one of these. */
  reply(id: string, prompt: string): boolean {
    const session = sessions.get(id);
    if (session) ask(session, prompt, answerTo(prompt, false), Date.now());
    return session !== undefined;
  },
  stop(id: string) {
    const session = sessions.get(id);
    if (!session?.next) return;
    session.said.push({ from: "action", text: "Interrupted by you" });
    session.next = null;
    session.lastActivity = Date.now();
  },
};

/** An agent: its name, place and what it does. */
type Machine = [name: string, x: number, y: number, instructions: string, over?: Partial<Agent>];

/** Belts are written as "Builder > Reviewer" or "Reviewer changes > Builder". */
function factoryOf(machines: Machine[], belts: string[]) {
  const idOf = (name: string) => name.toLowerCase().replaceAll(" ", "-");
  const agents = machines.map(
    ([name, x, y, instructions, over]): Agent => ({
      id: idOf(name),
      name,
      instructions,
      chosen: {},
      needsApproval: false,
      x,
      y,
      ...over,
    }),
  );
  return {
    agents,
    belts: belts.map((text): Belt => {
      const [left = "", to = ""] = text.split(" > ");
      const from = agents.find(({ name }) => left.startsWith(name))?.name ?? "";
      const when = left.slice(from.length).trim() || null;
      return { from: idOf(from), to: to === "dock" ? null : idOf(to), when };
    }),
  };
}

const PLANNING = "Read the project and write a short plan for the task. Change nothing.";
const REVIEWING = "Review the change against the task. Ask for changes only if something is wrong.";
const LINE = factoryOf(
  [
    ["Planner", 0, 0, PLANNING, { chosen: { model: "opus" } }],
    ["Builder", 1, 0, "Build what the plan says, with tests."],
    ["Reviewer", 2, 0, REVIEWING, { chosen: { model: "sonnet", effort: "high" } }],
  ],
  [
    "Planner > Builder",
    "Builder > Reviewer",
    "Reviewer changes > Builder",
    "Reviewer approved > dock",
  ],
);

const PLAN = "## Plan\n\n1. Write the test first\n2. Change only what it needs\n3. Keep the old links";
const BUILT = "Built as planned. The tests pass.";
const CHANGES = "The dark text on the map cannot be read.\n\nOutcome: changes";

/** A run that already went through some answers. The agents after them are still at work. */
function playedRun(
  path: string,
  task: string,
  factory: FactoryRecord["factory"],
  answers: string[],
  lastly: { isError?: boolean; limitEndsAt?: number } = {},
): FactoryRecord {
  const opened = Date.now();
  let now = opened - (answers.length + 1) * 4 * MINUTE;
  let run = newRun({ id: `${path}-run`, path }, task, factory, undefined, now);
  const startAll = () => {
    for (const step of run.steps.filter(({ state }) => state === "starting")) {
      const session = beginSession(path, step.cwd ?? path, promptFor(run, step), now);
      // Only what is left working goes on by the clock.
      if (session.next) session.next.at = opened + SHORTEST_MS + sessions.size * 500;
      run = started(run, step, session.id);
    }
  };
  startAll();
  answers.forEach((text, index) => {
    const step = run.steps.find(({ state }) => state === "working");
    const session = step?.sessionId && sessions.get(step.sessionId);
    if (!step || !session) return;
    now += 4 * MINUTE;
    const { isError = false, limitEndsAt } = index < answers.length - 1 ? {} : lastly;
    endTurn(session, text, now - MINUTE, !isError && !limitEndsAt);
    session.limit = limitEndsAt ? { text, endsAt: limitEndsAt } : undefined;
    const last = { id: "last", ...session.said.at(-1)! };
    const seen = { session: toSession(session), last, tokens: tokensOf(session.id) };
    run = advance(run, [{ stepId: step.id, ...seen }], now);
    startAll();
  });
  return { ...EMPTY_RECORD, factory, runs: [run] };
}

const BIG = factoryOf(
  [
    ["Scout", 0, 1, "Find what the project already has about the task."],
    ["Planner", 1, 1, "Split the task into independent parts."],
    ["Map Builder", 2, 0, "Build the part about the map."],
    ["Data Builder", 2, 1, "Build the part about the data."],
    ["Screen Builder", 2, 2, "Build the part about the screen."],
    ["Map Tester", 3, 0, "Test the map on slow phones."],
    ["Integrator", 4, 1, "Put the parts together in one branch."],
    ["Reviewer", 5, 1, "Review everything against the task.", { chosen: { model: "opus" } }],
    ["Writer", 6, 0, "Write what changed for the people who use it.", { chosen: { model: "haiku" } }],
    ["Releaser", 7, 1, "Prepare the release.", { needsApproval: true }],
  ],
  [
    "Scout > Planner",
    "Planner > Map Builder",
    "Planner > Data Builder",
    "Planner > Screen Builder",
    "Map Builder > Map Tester",
    "Map Tester > Integrator",
    "Data Builder > Integrator",
    "Screen Builder > Integrator",
    "Integrator > Reviewer",
    "Reviewer changes > Planner",
    "Reviewer approved > Writer",
    "Reviewer approved > Releaser",
    "Writer > Releaser",
    "Releaser > dock",
  ],
);

const LINE_WITH_APPROVAL = {
  ...LINE,
  agents: LINE.agents.map((agent) => ({ ...agent, needsApproval: agent.name === "Planner" })),
};

/** Set to start by itself after some minutes, or before, when it was missed. */
function dailyRecord(task: string, minutes: number, why?: string): FactoryRecord {
  const now = Date.now();
  const at = now + minutes * MINUTE;
  const time = timeOfDay(at, at);
  const missed = why ? { at, why } : null;
  const daily = { task, time, on: true, since: now, startedOn: [], missed };
  return { ...EMPTY_RECORD, factory: LINE, daily };
}

/** By the project's name. The ones left out have no factory yet. */
const PLAYED: Record<string, (path: string) => FactoryRecord> = {
  "plant-catalog": () => dailyRecord("Look for small upkeep, and do one thing", 1.5),
  "lighthouse-puzzle": () =>
    dailyRecord("Play a random level, and say what is unclear", -90, "The last task was still going on."),
  "tide-clock": () => ({ ...EMPTY_RECORD, factory: LINE }),
  "receipt-bot": (path) => ({
    ...playedRun(path, "Add a dark theme", LINE, [PLAN, BUILT, CHANGES]),
    backlog: {
      on: true,
      tasks: [
        { id: "csv", task: "Export the month as CSV" },
        { id: "photo", task: "Say why a photo could not be read" },
      ],
    },
  }),
  "workshop-site": (path) =>
    playedRun(path, "Let people book a visit", LINE_WITH_APPROVAL, [PLAN]),
  "recipe-box": (path) =>
    playedRun(path, "Scale a recipe to any number of people", LINE, [
      PLAN,
      BUILT,
      "It works for most recipes, but eggs come out as 1.5. I would not block it for that.",
    ]),
  "bike-routes": (path) =>
    playedRun(path, "Show how steep each route is", LINE, [PLAN, "You've hit your 5-hour limit."], {
      limitEndsAt: Date.now() + 40 * MINUTE,
    }),
  "harbor-map": (path) =>
    playedRun(path, "Show which docks are free right now", BIG, [PLAN, PLAN, "The API is overloaded."], {
      isError: true,
    }),
};

const records = new Map<string, FactoryRecord>();

export const demoFactories = {
  load(path: string): FactoryRecord {
    const record = records.get(path) ?? PLAYED[path.split("/")[2] ?? ""]?.(path) ?? EMPTY_RECORD;
    records.set(path, record);
    return record;
  },
  save: (path: string, record: FactoryRecord) => void records.set(path, record),
};
