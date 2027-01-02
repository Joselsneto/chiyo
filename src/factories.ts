import { backend } from "./backend";
import { takeNext, withBacklogOff, withBacklogOn, withoutTask, withTask } from "./domain/backlog";
import { whatIsDue, withDaily } from "./domain/daily";
import {
  activeRun,
  EMPTY_RECORD,
  lastStep,
  sessionOf,
  unseenRuns,
  type FactoryRecord,
  type Run,
  type Step,
} from "./domain/factory";
import type { FactoryControl } from "./domain/factory-control";
import { GO_ON, promptFor, talkPrompt } from "./domain/factory-prompt";
import {
  advance,
  agentOf,
  canDecide,
  decide,
  handedOver,
  newRun,
  notStarted,
  reopened,
  started,
  stopped,
  type Seen,
} from "./domain/factory-run";
import type { Session } from "./domain/types";

/** Not knowing what the sessions are doing for longer than this is no longer a moment. */
const BLIND_MS = 60_000;
const BLIND =
  "Chiyo cannot tell what the agents are doing, so this run is waiting. Check that `claude agents --json` works in the terminal.";

/** The largest real session, of 368 MB, took 0.24 s. This is enough even on a slow disk. */
const TOKENS_MS = 5_000;

/** Older runs are forgotten, to keep the file small. Their sessions stay where they are. */
const MAX_RUNS = 10;

interface Kept {
  record: FactoryRecord;
  /** What went wrong the last time, in plain language. */
  error: string | null;
  /** Nothing is saved over a file that could not be read. */
  isUnreadable: boolean;
}

/**
 * Keeps the factories of all projects, and is the only one that changes them. An agent is saved as
 * "starting" before it starts. If Chiyo closes before the answer, it is not started twice.
 */
export function keepFactories() {
  let all: Readonly<Record<string, Kept>> = {};
  const listeners = new Set<() => void>();
  const queues = new Map<string, Promise<unknown>>();
  const moving = new Set<string>();
  /** Since when it is not known what the sessions of a run are doing. */
  const blindSince = new Map<string, number>();
  /** The steps whose sessions were dealt with, by id. Each one is tried once, even if it fails. */
  const released = new Set<string>();
  /** What agents answered when they started, and could not be saved yet. */
  const unsaved = new Set<Answer>();

  const keptOf = (path: string): Kept =>
    all[path] ?? { record: EMPTY_RECORD, error: null, isUnreadable: true };

  const show = (path: string, news: Partial<Kept>) => {
    all = { ...all, [path]: { ...keptOf(path), ...news } };
    for (const listener of listeners) listener();
  };

  /** One at a time in each project, so that each change sees the ones before it. */
  const inTurn = (path: string, work: () => Promise<void>): Promise<void> => {
    const done = (queues.get(path) ?? Promise.resolve()).then(work);
    queues.set(
      path,
      done.catch(() => {}),
    );
    return done;
  };

  /** Called at each refresh, because another Chiyo may have moved it. */
  const load = (path: string) =>
    inTurn(path, async () => {
      const { record: before, isUnreadable } = keptOf(path);
      try {
        const record = await backend.loadFactory(path);
        if (isUnreadable) {
          const runs = record.runs.map((run) => (run.endedAt === null ? reopened(run) : run));
          show(path, { record: { ...record, runs }, error: null, isUnreadable: false });
        } else if (record.version > before.version) {
          show(path, { record });
        }
      } catch (cause) {
        // Something already read stays on the screen. If it cannot be saved either, that is said.
        if (isUnreadable) show(path, { error: messageOf(cause) });
      }
      for (const answer of unsaved) if (answer.path === path) void keep(answer);
    });

  const change = (path: string, next: (record: FactoryRecord) => FactoryRecord) =>
    inTurn(path, async () => {
      const { error, isUnreadable } = keptOf(path);
      if (isUnreadable) throw error ?? "This factory was not read yet.";
      let { record: before } = keptOf(path);
      let record = next(before);
      while (record !== before) {
        record = { ...record, version: before.version + 1 };
        if (await backend.saveFactory(path, record)) break;
        // Another Chiyo saved it first, so the change is made on top of that.
        before = await backend.loadFactory(path);
        record = next(before);
      }
      if (record === keptOf(path).record) return;
      show(path, { record, error: null });
      const run = activeRun(record);
      const wasStarting = activeRun(before)?.steps.filter(isStarting).map(({ id }) => id) ?? [];
      for (const step of run?.steps.filter(isStarting) ?? []) {
        if (run && !wasStarting.includes(step.id)) void start(path, run, step);
      }
    });

  const changeRun = (path: string, id: string, next: (run: Run) => Run) =>
    change(path, (record) => withRun(record, id, next));

  const start = async (path: string, run: Run, step: Step) => {
    const { name, chosen } = agentOf(run, step);
    const answer = { path, runId: run.id };
    try {
      const sessionId = step.sessionId
        ? await goOn(path, step)
        : await backend.startSession(step.cwd ?? path, promptFor(run, step), chosen);
      const note = (latest: Run) => started(latest, step, sessionId);
      void keep({ ...answer, note, atWork: [{ name, sessionId }] });
    } catch (cause) {
      const note = (latest: Run) => notStarted(latest, step, messageOf(cause));
      void keep({ ...answer, note, atWork: [] });
    }
  };

  /**
   * Saves what an agent answered when it started. Until that works, the step stays as "starting",
   * as every other Chiyo sees it, and each refresh tries again.
   */
  const keep = async (answer: Answer) => {
    const { path, runId, note, atWork } = answer;
    unsaved.delete(answer);
    try {
      await changeRun(path, runId, note);
    } catch (cause) {
      unsaved.add(answer);
      return show(path, { error: messageOf(cause) });
    }
    const latest = keptOf(path).record.runs.find(({ id }) => id === runId);
    if (!latest?.stopped) return;
    await stopAgents(atWork).catch((cause) => show(path, { error: messageOf(cause) }));
  };

  /**
   * Moves the run on, by what its sessions are doing. Called at each refresh. `sessions` is null
   * when that is not known. An agent in the middle of its work could look finished then.
   */
  const move = async (path: string, sessions: Session[] | null, now: number) => {
    if (sessions) releaseNext(path, sessions);
    const run = activeRun(keptOf(path).record);
    if (sessions || !run) {
      if (blindSince.delete(path) && keptOf(path).error === BLIND) show(path, { error: null });
    } else {
      const since = blindSince.get(path) ?? now;
      blindSince.set(path, since);
      if (now - since > BLIND_MS) show(path, { error: BLIND });
    }
    if (!sessions || !run || moving.has(path)) return;
    moving.add(path);
    try {
      const watched = run.steps.filter(
        (step) => step.sessionId && (step.state === "working" || canDecide(step)),
      );
      const seen = await Promise.all(watched.map((step) => lookAtResult(step, sessions)));
      await changeRun(path, run.id, (latest) =>
        advance(
          latest,
          seen.filter((one) => one !== null),
          now,
        ),
      );
    } catch (cause) {
      show(path, { error: messageOf(cause) });
    } finally {
      moving.delete(path);
    }
  };

  /**
   * Starts the task of every day if its time came. Called at each refresh. A refresh can be slow, or
   * go on hours later when the computer wakes up, so what counts is the time right before saving.
   * `sessions` is null when it is not known what they do, and then the last task may have ended.
   */
  const startDaily = async (path: string, sessions: Session[] | null) => {
    const { record } = keptOf(path);
    if (!record.daily?.on || (!sessions && activeRun(record))) return;
    await change(path, (latest) => {
      const due = whatIsDue(latest, Date.now());
      if (!due) return latest;
      const next = { ...latest, daily: due.daily };
      return due.starts ? withNewRun(next, path, due.daily.task, { byItself: true }) : next;
    }).catch((cause) => show(path, { error: messageOf(cause) }));
  };

  /** Starts the next task of the backlog if the last one ended. Called at each refresh. */
  const startNext = async (path: string) => {
    const { record } = keptOf(path);
    if (!record.backlog?.on || activeRun(record)) return;
    await change(path, (latest) => withNext(latest, path, { followsOn: true })).catch((cause) =>
      show(path, { error: messageOf(cause) }),
    );
  };

  /**
   * One at each refresh, which is soon enough. Also after the run ended, if Chiyo was closed, or if
   * the next one started by itself right after it.
   */
  const releaseNext = (path: string, sessions: Session[]) => {
    const step = keptOf(path)
      .record.runs.flatMap(handedOver)
      .find((one) => !released.has(one.id) && sessionOf(one, sessions)?.isIdle);
    if (step) void release(path, step);
  };

  /** Gives back the memory of an agent that did its part. Its conversation can still go on. */
  const release = async (path: string, step: Step) => {
    released.add(step.id);
    // The person may have answered it since the last refresh.
    const sessions = await sessionsNow(path, step, Date.now());
    const seen = sessions && (await look(step, sessions));
    if (!seen?.session?.isIdle) return void released.delete(step.id);
    // They talked with it after its result, so it is theirs.
    if (seen.last && seen.last.text !== step.result) return;
    // Nothing is lost if it fails: Claude Code ends what stays idle, only later.
    await backend.stopSession(seen.session.id).catch(() => {});
  };

  /** The person may have answered the agent a moment ago. Only what they saw moves on. */
  const checkAsSeen = async (path: string, run: Run, step: Step) => {
    const now = Date.now();
    const sessions = await sessionsNow(path, step, now);
    const seen = sessions && (await lookAtResult(step, sessions));
    if (!seen) throw "Could not check if it went back to work. Nothing moved on. Try again in a moment.";
    await changeRun(path, run.id, (latest) => advance(latest, [seen], now));
    const { session, last } = seen;
    const hasNews = session !== null && session.lastActivity > (step.endedAt ?? 0);
    // Its answer takes a moment to reach the file, and until then the old one is still there.
    if ((session && session.state !== "finished") || (hasNews && !last?.endsTurn)) {
      throw "It went back to work. Pass it on when it ends.";
    }
    const latest = keptOf(path).record.runs.find(({ id }) => id === run.id);
    if (latest?.steps.find(({ id }) => id === step.id)?.result !== step.result) {
      throw "It has a new result. Look at it before you pass it on.";
    }
  };

  const control = (path: string): FactoryControl => {
    const { record, error } = keptOf(path);
    return {
      record,
      error,
      save: (factory) => change(path, (latest) => ({ ...latest, factory })),
      run: (task, startAt) =>
        change(path, (latest) => {
          if (activeRun(latest)) throw "A task is already going through this factory.";
          if (!task.trim()) throw "Write the task first.";
          return withNewRun(latest, path, task.trim(), {}, startAt);
        }),
      async stop() {
        const atWork: AtWork[] = [];
        await change(path, (latest) => {
          const run = activeRun(latest);
          if (!run) return latest;
          // One that is still starting is stopped as soon as it answers.
          atWork.push(...agentsAtWork(run));
          // Whoever stops a task does not expect another one to start.
          return withBacklogOff(withRun(latest, run.id, (one) => stopped(one, Date.now())));
        });
        await stopAgents(atWork);
      },
      async decide(stepId, decision) {
        // Another Chiyo may have put it back to work. What is passed on is compared with what the
        // person saw, so that one is not read again here.
        if (decision.kind === "retry") await load(path);
        const run = activeRun(keptOf(path).record);
        if (!run) throw "This run already ended.";
        const step = run.steps.find(({ id }) => id === stepId);
        // What looks stopped may not be, and two agents must not do the same step.
        if (decision.kind === "retry" && step?.sessionId && canDecide(step)) {
          await stopAgents([{ name: agentOf(run, step).name, sessionId: step.sessionId }]);
        }
        if (decision.kind === "pass" && (step?.state === "approval" || step?.state === "choice")) {
          await checkAsSeen(path, run, step);
        }
        await changeRun(path, run.id, (latest) => decide(latest, stepId, decision, Date.now()));
      },
      async talk(agentId, prompt) {
        const agent = keptOf(path).record.factory.agents.find(({ id }) => id === agentId);
        if (!agent) throw "This agent no longer exists.";
        if (!prompt.trim()) throw "Write something first.";
        const sessionId = await backend.startSession(path, talkPrompt(agent, prompt), agent.chosen);
        await change(path, (latest) => ({
          ...latest,
          chats: { ...latest.chats, [agentId]: sessionId },
        }));
      },
      setDaily: (daily) => change(path, (latest) => withDaily(latest, daily, Date.now())),
      addToBacklog(task) {
        const id = crypto.randomUUID();
        return change(path, (latest) => withTask(latest, id, task));
      },
      removeFromBacklog: (taskId) => change(path, (latest) => withoutTask(latest, taskId)),
      setBacklogOn: (on) =>
        change(path, (latest) =>
          on ? withNext(withBacklogOn(latest), path, {}) : withBacklogOff(latest),
        ),
    };
  };

  return {
    load,
    move,
    startDaily,
    startNext,
    control,
    all: () => all,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** The sessions a factory needs to see, even when there are many more recent ones. */
export function sessionsOf({ runs, chats }: FactoryRecord): string[] {
  const [, ...earlier] = unseenRuns(runs);
  const steps = [...(runs[0]?.steps ?? []), ...earlier.map(lastStep)];
  return [...steps.flatMap((step) => step?.sessionId ?? []), ...Object.values(chats)];
}

const isStarting = ({ state }: Step) => state === "starting";

function withNewRun(
  record: FactoryRecord,
  path: string,
  task: string,
  /** What started it, if it was not the person. */
  by: Pick<Run, "byItself" | "followsOn">,
  startAt?: string,
): FactoryRecord {
  const id = crypto.randomUUID();
  const run = newRun({ id, path }, task, record.factory, startAt, Date.now());
  return { ...record, runs: [{ ...run, ...by }, ...record.runs].slice(0, MAX_RUNS) };
}

/** Leaving the backlog and starting are one change, so that no task is lost or starts twice. */
function withNext(
  record: FactoryRecord,
  path: string,
  by: Pick<Run, "followsOn">,
): FactoryRecord {
  const next = takeNext(record);
  if (!next) return record;
  return next.task === null ? next.record : withNewRun(next.record, path, next.task, by);
}

/** The same record if the run did not change, so that nothing is saved. */
function withRun(record: FactoryRecord, id: string, next: (run: Run) => Run): FactoryRecord {
  const before = record.runs.find((run) => run.id === id);
  const after = before && next(before);
  if (!after || JSON.stringify(after) === JSON.stringify(before)) return record;
  return { ...record, runs: record.runs.map((run) => (run === before ? after : run)) };
}

/** Null if its conversation could not be read. The next refresh tries again. */
async function look(step: Step, sessions: Session[]): Promise<Seen | null> {
  const session = sessionOf(step, sessions);
  const hasNews = session?.state === "finished" && session.lastActivity > (step.endedAt ?? 0);
  if (!hasNews) return { stepId: step.id, session, last: null };
  try {
    const { messages } = await backend.conversation(session.transcript, {});
    return { stepId: step.id, session, last: messages.at(-1) ?? null };
  } catch {
    return null;
  }
}

/**
 * Also what it spent, if there is a result to take. That goes through the session's whole files, and
 * the run goes on all the same without it, or if it takes too long.
 */
async function lookAtResult(step: Step, sessions: Session[]): Promise<Seen | null> {
  const seen = await look(step, sessions);
  if (!seen?.session || !seen.last?.endsTurn) return seen;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tokens = await Promise.race([
    backend.tokens(seen.session.transcript).catch(() => null),
    new Promise<null>((resolve) => (timer = setTimeout(resolve, TOKENS_MS, null))),
  ]);
  clearTimeout(timer);
  return { ...seen, tokens: tokens ?? undefined };
}

/** With the one of the step among them. Null if it is not known what they are doing. */
async function sessionsNow(path: string, step: Step, now: number): Promise<Session[] | null> {
  const live = await backend.liveSessions();
  const keep = step.sessionId ? [step.sessionId] : [];
  return live && backend.sessions(path, now, live, keep).catch(() => null);
}

/** Continues the session that a usage limit stopped. Returns its id. */
async function goOn(path: string, step: Step): Promise<string> {
  const sessions = await sessionsNow(path, step, Date.now());
  if (!sessions) throw "The usage limit ended, but Chiyo could not check what this agent is doing.";
  const session = sessionOf(step, sessions);
  if (!session) throw "The usage limit ended, but its session was not found.";
  // The person, or the session itself, was faster.
  if (session.state === "working" || !session.limit) return session.id;
  if (typeof session.reply === "string") {
    throw "The usage limit ended, but Chiyo cannot continue its conversation. Open it to see why.";
  }
  await backend.reply(session.reply, GO_ON);
  return session.id;
}

interface AtWork {
  name: string;
  sessionId: string;
}

/** What an agent answered when it started. */
interface Answer {
  path: string;
  runId: string;
  note: (run: Run) => Run;
  /** What to stop if the run was stopped meanwhile. */
  atWork: AtWork[];
}

const agentsAtWork = (run: Run): AtWork[] =>
  run.steps.flatMap((step) =>
    // One that a limit paused is still open.
    (step.state === "working" || step.state === "paused") && step.sessionId
      ? [{ name: agentOf(run, step).name, sessionId: step.sessionId }]
      : [],
  );

async function stopAgents(agents: AtWork[]): Promise<void> {
  const failures = await Promise.all(
    agents.map(({ name, sessionId }) =>
      backend.stopSession(sessionId).then(
        () => null,
        (cause) => `${name} could not be stopped, and may still be working: ${messageOf(cause)}`,
      ),
    ),
  );
  const failed = failures.filter((failure) => failure !== null);
  if (failed.length > 0) throw failed.join("\n");
}

export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}
