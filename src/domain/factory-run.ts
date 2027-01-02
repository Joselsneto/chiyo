import {
  forwardBelts,
  isSameOutcome,
  outcomesOf,
  pausedUntil,
  problemIn,
  reaches,
  readOutcome,
  startingAgents,
  type Agent,
  type Decision,
  type Factory,
  type Run,
  type Step,
} from "./factory";
import type { Message, Session } from "./types";

/**
 * How a run moves. Each function takes the run as it is and returns it as it should be. The ones
 * that can free an agent mark it as "starting", and whoever called saves that before starting it.
 */

/** More than this by itself, and the run asks the person. Otherwise a loop could go on all night. */
export const MAX_TIMES = 3;
/**
 * More than this in the whole run, and it asks too. The ready lines take up to 7. A line of 10 agents
 * takes 17 when a review sends most of it back once, and a second time is worth a look.
 */
export const MAX_STEPS = 20;
/** A session's file takes a moment to appear. */
const MISSING_MS = 60_000;
/** The last words of a session take a moment to reach its file. */
const QUIET_MS = 30_000;
/** Clocks differ, and a session may go on by itself when its limit ends. */
const AFTER_LIMIT_MS = 60_000;

export function newRun(
  { id, path }: Pick<Run, "id" | "path">,
  task: string,
  factory: Factory,
  startAt: string | undefined,
  now: number,
): Run {
  const problem = problemIn(factory);
  if (problem) throw problem;
  const starting = startingAgents(factory);
  const starts =
    starting.length > 0 ? starting : factory.agents.filter((agent) => agent.id === startAt);
  if (starts.length === 0) throw "Every agent is in a loop. Choose where it starts.";
  const run: Run = {
    id,
    path,
    task,
    factory,
    steps: [],
    startedAt: now,
    endedAt: null,
    stopped: false,
  };
  return startReady(
    starts.reduce((next, { id: agentId }) => add(next, newStep(next, agentId, [])), run),
    now,
  );
}

/** What was seen of a step's session. */
export interface Seen {
  stepId: string;
  /** Null if it was not found. */
  session: Session | null;
  /** The last thing in its conversation. */
  last: Message | null;
  /** What its session spent. Absent if that is not known. */
  tokens?: number;
}

/** Moves the run on, by what its sessions did since the last time. */
export function advance(run: Run, seen: Seen[], now: number): Run {
  if (run.endedAt !== null) return run;
  return startReady(
    resumeDue(
      seen.reduce((next, one) => observe(next, one, now), run),
      now,
    ),
    now,
  );
}

/** Each goes on in the session it has, so that what it already did is not lost. */
function resumeDue(run: Run, now: number): Run {
  const isDue = ({ state, resumesAt }: Step) =>
    state === "paused" && now >= (resumesAt ?? 0) + AFTER_LIMIT_MS;
  return {
    ...run,
    steps: run.steps.map((step) =>
      isDue(step)
        ? { ...step, state: "starting", error: null, resumesAt: null, startedAt: now }
        : step,
    ),
  };
}

export function decide(run: Run, stepId: string, decision: Decision, now: number): Run {
  const step = run.steps.find(({ id }) => id === stepId);
  if (run.endedAt !== null || !step || !canDecide(step)) {
    throw "This agent is no longer waiting for you.";
  }
  // Whatever was decided about the one that asks, the others go on too.
  if (step.atCeiling) run = { ...run, ceiling: startedIn(run) + MAX_STEPS };
  if (decision.kind === "retry") {
    const earlierTokens = step.startedAt === null ? step.earlierTokens : (step.tokens ?? null);
    const again = { ...newStep(run, step.agentId, step.from), id: step.id, earlierTokens };
    return startReady(put(run, again), now, step.id);
  }
  if (step.state === "failed" || step.state === "paused") {
    return startReady(put(run, { ...step, state: "done" }), now);
  }

  const outcomes = outcomesOf(run.factory, step.agentId);
  const outcome = outcomes.find((one) => isSameOutcome(one, decision.outcome ?? "")) ?? null;
  if (outcomes.length > 0 && outcome === null) throw "Choose where its result goes.";
  return startReady(deliver(run, { ...step, outcome }, now), now);
}

export const stopped = (run: Run, now: number): Run => ({ ...run, endedAt: now, stopped: true });

export const started = (run: Run, step: Step, sessionId: string): Run =>
  answered(run, { ...step, state: "working", sessionId });

export const notStarted = (run: Run, step: Step, error: string): Run =>
  answered(run, { ...step, state: "failed", error });

/** An answer can come late. Meanwhile the person may have gone on without it, or tried again. */
function answered(run: Run, step: Step): Run {
  const latest = run.steps.find(({ id }) => id === step.id);
  const isLate = latest?.state === "done" || latest?.startedAt !== step.startedAt;
  return isLate ? run : put(run, step);
}

/** After Chiyo closed. What was starting may be running, so it is not started again. */
export function reopened(run: Run): Run {
  return run.steps
    .filter(({ state }) => state === "starting")
    .reduce(
      (next, step) =>
        notStarted(
          next,
          step,
          "Chiyo closed while starting it, so it may be running. Look for it on the board before trying again.",
        ),
      run,
    );
}

/**
 * The steps whose result another agent is already working with. Not in it are the ones that hold
 * their result, and the last ones, whose result nobody else got.
 */
export const handedOver = ({ steps }: Run): Step[] =>
  steps.filter(({ id }) => steps.some(({ from, sessionId }) => sessionId && from.includes(id)));

/** It is not at work. All but the ones that a usage limit paused wait for the person. */
export const canDecide = ({ state }: Step) =>
  state === "approval" || state === "choice" || state === "failed" || state === "paused";

/** Takes note of what a step's session did. The person may also have answered it there. */
function observe(run: Run, { stepId, session, last, tokens }: Seen, now: number): Run {
  const step = run.steps.find(({ id }) => id === stepId);
  const isOver = !step || (step.state !== "working" && !canDecide(step));
  // It may have moved on, or started again in another session, since it was seen.
  if (isOver || !step.sessionId || (session && !session.id.startsWith(step.sessionId))) return run;
  if (!session) {
    return step.state === "working" && now - (step.startedAt ?? 0) > MISSING_MS
      ? put(run, { ...step, state: "failed", error: "Its session was not found." })
      : run;
  }

  const { id: sessionId, cwd, branch, lastActivity: endedAt } = session;
  const found: Step = { ...step, sessionId, cwd, branch, tokens: undefined };
  if (session.state === "stalled") {
    return put(run, { ...found, state: "failed", error: "It went quiet before finishing.", endedAt });
  }
  const { limit } = session;
  if (limit && session.state !== "working") {
    const { text: error, endsAt: resumesAt } = limit;
    // One that was over before it went on again says nothing new.
    if (resumesAt > (step.startedAt ?? 0)) {
      return put(run, { ...found, state: "paused", error, resumesAt, endedAt });
    }
    if (step.state === "failed") return run;
  }
  if (session.state !== "finished") {
    return put(run, { ...found, state: "working", error: null, resumesAt: null, endedAt: null });
  }
  if (endedAt <= (step.endedAt ?? 0)) return run;
  if (!last?.endsTurn) {
    if (now - endedAt < QUIET_MS) return put(run, found);
    const error = last?.from === "agent" ? last.text : "It ended without an answer.";
    return put(run, { ...found, state: "failed", error, endedAt });
  }

  const outcomes = outcomesOf(run.factory, step.agentId);
  const outcome = readOutcome(last.text, outcomes);
  const ended: Step = { ...found, result: last.text, outcome, error: null, endedAt };
  if (tokens !== undefined && step.earlierTokens !== null) {
    ended.tokens = tokens + (step.earlierTokens ?? 0);
  }
  if (agentOf(run, step).needsApproval) return put(run, { ...ended, state: "approval" });
  if (outcomes.length > 0 && outcome === null) return put(run, { ...ended, state: "choice" });
  return deliver(run, ended, now);
}

/** Takes the step's result to where its belts lead. */
function deliver(run: Run, step: Step, now: number): Run {
  const { outcome } = step;
  const targets = new Set(
    run.factory.belts
      .filter(({ from }) => from === step.agentId)
      .filter(({ when }) => when === null || (outcome !== null && isSameOutcome(when, outcome)))
      .flatMap(({ to }) => to ?? []),
  );
  let next = put(run, { ...step, state: "done" });
  for (const agentId of targets) {
    const waiting = next.steps.find(
      (one) => one.agentId === agentId && one.startedAt === null && one.state !== "done",
    );
    if (waiting) {
      next = put(next, { ...waiting, from: [...waiting.from, step.id] });
      continue;
    }
    const added = newStep(next, agentId, [step.id]);
    const times = next.steps.filter((one) => one.agentId === agentId && one.startedAt !== null);
    const error = `It already worked ${MAX_TIMES} times in this run.`;
    next = add(
      next,
      times.length < MAX_TIMES ? added : { ...added, state: "failed", error, endedAt: now },
    );
  }
  return next;
}

/**
 * Starts every agent that nothing else can still deliver to. Ends the run if nothing is left.
 * While a usage limit holds the run, only the one the person wants to try starts. At the ceiling
 * too, and the first of the others asks for all of them.
 */
function startReady(run: Run, now: number, tried?: string): Run {
  const open = run.steps.filter(({ state }) => state !== "done");
  if (open.length === 0) return { ...run, endedAt: now };
  const starts = run.steps.filter(({ from }) => from.length === 0);
  const forward = forwardBelts(
    run.factory,
    starts.map(({ agentId }) => agentId),
  );
  const isPaused = pausedUntil(run) !== null;
  // Of two turns of the same agent, only the later one waits. Otherwise both would, forever.
  const isBefore = (other: Step, step: Step) =>
    other.agentId === step.agentId
      ? open.indexOf(other) < open.indexOf(step)
      : reaches(forward, other.agentId, step.agentId);
  const isHeld = (step: Step) =>
    (isPaused && step.id !== tried) || open.some((other) => isBefore(other, step));
  const { ceiling = MAX_STEPS } = run;
  let count = startedIn(run);
  let isAsking = open.some(({ state, atCeiling }) => state === "failed" && atCeiling);
  const startOrAsk = (step: Step): Step => {
    if (step.state !== "ready" || isHeld(step)) return step;
    if (step.id === tried || (count < ceiling && !isAsking)) {
      count++;
      return { ...step, state: "starting", cwd: inheritedFolder(run, step), startedAt: now };
    }
    if (isAsking) return step;
    isAsking = true;
    const error = `The agents already worked ${count} times in this run, so nothing else starts. If you go on, they can work ${MAX_STEPS} more times.`;
    return { ...step, state: "failed", atCeiling: true, error, endedAt: now };
  };
  return { ...run, steps: run.steps.map(startOrAsk) };
}

/** One that goes on after a usage limit is the same step, and counts once. */
const startedIn = ({ steps }: Run) => steps.filter(({ startedAt }) => startedAt !== null).length;

/**
 * The folder where the work so far is, to go on in it. Null, for the project's own folder, if the
 * work came from several agents or went to several: two of them must never edit the same folder.
 */
function inheritedFolder(run: Run, { from }: Step): string | null {
  const [sender, ...others] = from;
  if (!sender || others.length > 0) return null;
  const isShared = run.steps.filter((step) => step.from.includes(sender)).length > 1;
  const cwd = run.steps.find(({ id }) => id === sender)?.cwd ?? null;
  return isShared || cwd === run.path ? null : cwd;
}

export function agentOf({ factory }: Run, { agentId }: Step): Agent {
  const agent = factory.agents.find(({ id }) => id === agentId);
  if (!agent) throw `The run has no agent ${agentId}.`;
  return agent;
}

function newStep(run: Run, agentId: string, from: string[]): Step {
  return {
    id: `${run.id}-${run.steps.length + 1}`,
    agentId,
    state: "ready",
    from,
    sessionId: null,
    cwd: null,
    branch: null,
    result: null,
    outcome: null,
    error: null,
    resumesAt: null,
    startedAt: null,
    endedAt: null,
  };
}

const add = (run: Run, step: Step): Run => ({ ...run, steps: [...run.steps, step] });

const put = (run: Run, step: Step): Run => ({
  ...run,
  steps: run.steps.map((one) => (one.id === step.id ? step : one)),
});
