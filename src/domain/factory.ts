import type { Chosen, Session } from "./types";

/** An agent of one project, and where its machine stands. */
export interface Agent {
  id: string;
  name: string;
  /** What it does in every task. */
  instructions: string;
  chosen: Chosen;
  /** The person looks at its result before it moves on. */
  needsApproval: boolean;
  /** In cells of the floor, not in pixels. */
  x: number;
  y: number;
}

/** Takes the result of one agent to another. */
export interface Belt {
  from: string;
  /** Null is the shipping dock, where a result leaves the factory. */
  to: string | null;
  /** The only outcome it carries, such as "approved". Null carries any. */
  when: string | null;
}

export interface Factory {
  agents: Agent[];
  belts: Belt[];
}

/**
 * - ready: has something delivered, but something else can still arrive
 * - starting: the command that starts its session was called and has not answered
 * - working: its session exists. What it is doing now is the session's own state
 * - approval: it ended, and the person looks at it before it moves on
 * - choice: it ended without saying which of its belts to use
 * - paused: a usage limit stopped it, and it goes on by itself after `resumesAt`
 * - failed: it has no result, and `error` says why
 * - done: its result moved on, or there was nowhere to take it
 */
export type StepState =
  | "ready"
  | "starting"
  | "working"
  | "approval"
  | "choice"
  | "paused"
  | "failed"
  | "done";

/** One agent working once in a run. */
export interface Step {
  id: string;
  agentId: string;
  state: StepState;
  /** The steps whose results it got. Empty when it starts the run. */
  from: string[];
  /** As in `Session`, or only its beginning until the session is found. Null until it starts. */
  sessionId: string | null;
  /** Where it worked. */
  cwd: string | null;
  branch: string | null;
  result: string | null;
  outcome: string | null;
  error: string | null;
  /** What it spent, with any earlier try, once it has a result. Absent if that is not known. */
  tokens?: number;
  /** What the person had it try again spent. Null if that is not known, absent if it never did. */
  earlierTokens?: number | null;
  /** It did not start because the run got to its ceiling, and it asks for all the others. */
  atCeiling?: true;
  /** When the usage limit that paused it ends. */
  resumesAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
}

/** One task going through the factory. */
export interface Run {
  id: string;
  /** The project's folder. */
  path: string;
  task: string;
  /** As it was at the start, so that editing does not disturb the run. */
  factory: Factory;
  steps: Step[];
  startedAt: number;
  endedAt: number | null;
  /** The person ended it. */
  stopped: boolean;
  /** How many steps it can take, once the person let it go on beyond the usual. */
  ceiling?: number;
  /** Nobody clicked: the time of its `Daily` came. */
  byItself?: true;
  /** Nobody clicked: it was the next in the backlog when the one before it ended. */
  followsOn?: true;
}

/** A task that starts by itself every day, while Chiyo is open. */
export interface Daily {
  task: string;
  /** By the local clock, wherever the computer is. As in "08:30". */
  time: string;
  on: boolean;
  /** What was due until then is settled: it started, it was missed, or this was not on yet. */
  since: number;
  /** The days it started on, most recent first. It never starts twice on the same one. */
  startedOn: string[];
  /** When it should have started the last time, and why it did not. Null if it did. */
  missed: { at: number; why: string } | null;
}

/** Tasks that wait for their turn, the next one first. */
export interface Backlog {
  tasks: { id: string; task: string }[];
  /** When a run ends, the next task starts. */
  on: boolean;
}

/** Everything Chiyo keeps about a project's factory. */
export interface FactoryRecord {
  /** One more each time it is saved. Another Chiyo, open at the same time, may save it too. */
  version: number;
  factory: Factory;
  /** Most recent first. Only the first one can still be going on. */
  runs: Run[];
  /** The last session the person started with each agent outside a run, by the agent's id. */
  chats: Record<string, string>;
  /** Not there until the person sets one. A Chiyo that does not know it yet leaves it as it is. */
  daily?: Daily;
  /** The same. Not there until the person adds a task. */
  backlog?: Backlog;
}

/**
 * What the person can do about a step that is waiting for them.
 * - pass: its result moves on. If it has none, the run goes on without it
 * - retry: it works again, in a new session
 */
export type Decision =
  | { kind: "pass"; outcome: string | null }
  | { kind: "retry" };

export const EMPTY_RECORD: FactoryRecord = {
  version: 0,
  factory: { agents: [], belts: [] },
  runs: [],
  chats: {},
};

/** Why it cannot run yet, in plain language. Null if it can. */
export function problemIn({ agents, belts }: Factory): string | null {
  if (agents.length === 0) return "Add an agent first.";
  if (agents.some(({ name }) => !name.trim())) return "Every agent needs a name.";
  const ids = new Set(agents.map(({ id }) => id));
  if (ids.size < agents.length) return "Two agents have the same id.";
  const seen = new Set<string>();
  for (const { from, to, when } of belts) {
    if (!ids.has(from) || (to !== null && !ids.has(to))) {
      return "A belt leads to an agent that no longer exists.";
    }
    if (from === to) return "A belt cannot bring a result back to the agent it came from.";
    if (when !== null && !normalize(when)) return "A belt for one outcome needs to say which.";
    const belt = JSON.stringify([from, to, when && normalize(when)]);
    if (seen.has(belt)) return "Two belts are the same.";
    seen.add(belt);
  }
  return null;
}

/**
 * Who gets the task. None if all of them are in a loop, and then the person picks one.
 * An agent without any belt stays out when others have them: it was not connected yet, and would
 * do the whole task alone.
 */
export function startingAgents({ agents, belts }: Factory): Agent[] {
  return agents.filter(
    ({ id }) =>
      belts.every(({ to }) => to !== id) &&
      (belts.length === 0 || belts.some(({ from }) => from === id)),
  );
}

/** For when the only conditional belt is not the one to use. */
const NO_OTHER_BELT = ["done", "none"];

/** What an agent can answer about its own work. Empty if all of its belts always carry. */
export function outcomesOf({ belts }: Factory, agentId: string): string[] {
  const outcomes = new Map<string, string>();
  for (const { from, when } of belts) {
    if (from === agentId && when !== null && !outcomes.has(normalize(when))) {
      outcomes.set(normalize(when), when.trim());
    }
  }
  if (outcomes.size !== 1) return [...outcomes.values()];
  // With a single one there would be no way to say that it does not apply.
  return [...outcomes.values(), ...NO_OTHER_BELT.filter((word) => !outcomes.has(word)).slice(0, 1)];
}

export const isSameOutcome = (a: string, b: string) => normalize(a) === normalize(b);

/** The outcome in the last line that says one. Null if there is none, or it is not in `outcomes`. */
export function readOutcome(text: string, outcomes: string[]): string | null {
  const said = text
    .split("\n")
    .map((line) => /^[^\p{L}\p{N}]*outcome[^\p{L}\p{N}]*:(.*)$/iu.exec(line)?.[1])
    .findLast((line) => line !== undefined);
  return outcomes.find((outcome) => said !== undefined && isSameOutcome(outcome, said)) ?? null;
}

/** Agents decorate what they write, as in "**Approved.**". */
function normalize(outcome: string): string {
  return outcome.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

/** How many belts away from `starts` each agent is. The ones that cannot be reached are not in it. */
function distances(belts: Belt[], starts: string[]): Map<string, number> {
  const found = new Map(starts.map((id) => [id, 0]));
  // Goes through what is added along the way too.
  for (const [id, distance] of found) {
    for (const { from, to } of belts) {
      if (from === id && to !== null && !found.has(to)) found.set(to, distance + 1);
    }
  }
  return found;
}

/** Whether something in `from` can still arrive at `to`. An agent always reaches itself. */
export function reaches(belts: Belt[], from: string, to: string): boolean {
  return distances(belts, [from]).has(to);
}

/**
 * The belts that take the work forward, without the ones that close a loop. Only these make an
 * agent wait for another: if loops counted, everybody in one would wait for each other.
 * What closes a loop is the last belt found in it, and a belt that always carries is never it when
 * there is a conditional one, such as "changes".
 */
export function forwardBelts({ belts }: Factory, starts: string[]): Belt[] {
  const far = distances(belts, starts);
  const order = ({ from, when }: Belt) =>
    (when === null ? 0 : belts.length + 1) + (far.get(from) ?? belts.length);
  const forward: Belt[] = [];
  for (const belt of [...belts].sort((a, b) => order(a) - order(b))) {
    if (belt.to !== null && !reaches(forward, belt.to, belt.from)) forward.push(belt);
  }
  return forward;
}

/** For a chat: `sessionOf({ sessionId: chats[agentId] ?? null }, sessions)`. */
export function sessionOf({ sessionId }: Pick<Step, "sessionId">, sessions: Session[]): Session | null {
  return (sessionId && sessions.find(({ id }) => id.startsWith(sessionId))) || null;
}

/** Throws if what was stored is not a record. An empty one in its place would erase it. */
export function parseFactory(stored: unknown): FactoryRecord {
  if (stored === null) return EMPTY_RECORD;
  const { version, factory, runs, chats, daily, backlog } = stored as Partial<FactoryRecord>;
  const isFactory = (one: Partial<Factory> | undefined) =>
    Array.isArray(one?.agents) && Array.isArray(one.belts);
  const isRun = (run: Partial<Run> | null) => isFactory(run?.factory) && Array.isArray(run?.steps);
  const isDaily =
    !daily ||
    (typeof daily.task === "string" &&
      isTime(daily.time) &&
      typeof daily.since === "number" &&
      Array.isArray(daily.startedOn));
  const isBacklog =
    !backlog ||
    (Array.isArray(backlog.tasks) && backlog.tasks.every((one) => typeof one?.task === "string"));
  const isWhole = Array.isArray(runs) && runs.every(isRun) && chats && isDaily && isBacklog;
  if (typeof version !== "number" || !isFactory(factory) || !isWhole) {
    throw "This project's factory was saved in a way Chiyo does not understand.";
  }
  return stored as FactoryRecord;
}

export const isTime = (text: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text);

/** Until when a usage limit holds the run. Null if none does. */
export function pausedUntil(run: Run): number | null {
  const paused = run.endedAt === null ? run.steps.filter(({ state }) => state === "paused") : [];
  return paused.length > 0 ? Math.max(...paused.map(({ resumesAt }) => resumesAt ?? 0)) : null;
}

/** The one that ended last. Once the run ends, its result is the one for the person. */
export function lastStep({ steps }: Run): Step | undefined {
  return [...steps].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))[0];
}

/**
 * The last run, and the ones before it that the backlog followed with another. The person did not
 * have to look at their results for that.
 */
export function unseenRuns(runs: Run[]): Run[] {
  const begun = runs.findIndex(({ followsOn }) => !followsOn);
  return begun < 0 ? runs : runs.slice(0, begun + 1);
}

/** The run that is going on, if any. */
export function activeRun({ runs }: Pick<FactoryRecord, "runs">): Run | null {
  return runs[0]?.endedAt === null ? runs[0] : null;
}
