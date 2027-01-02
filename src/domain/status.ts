import { activeRun, sessionOf, type Run, type Step } from "./factory";
import { timeOfDay } from "./time";
import { toTitle } from "./title";
import type {
  Dismissed,
  Item,
  Project,
  ProjectBoard,
  PullRequest,
  Session,
  Status,
  Verification,
} from "./types";

/** A session with no news for longer than this no longer counts as pending. */
export const SESSION_RELEVANT_MS = 24 * 60 * 60 * 1000;

/** A session that Chiyo continued takes a moment to look like it. */
const GOING_ON_MS = 60_000;

const PRIORITY: Record<Status, number> = { waiting: 0, problem: 1, working: 2, idle: 3 };

export function buildBoard(
  project: Project,
  read: Session[],
  /** Null until GitHub answers for the first time. */
  pullRequests: PullRequest[] | null,
  githubNotice: string | null,
  now: number,
  dismissed: Dismissed = {},
  /** Of the project's factory, most recent first. */
  runs: Run[] = [],
): ProjectBoard {
  const sessions = read.map((session) => asInRun(session, runs, now));
  const [run] = runs;
  const shown = sessions.filter((session) => !isCovered(session, runs));
  const inRun = shown.filter((session) => run && stepOf(session, run));
  const others = shown.filter((session) => !inRun.includes(session));
  const items = [
    ...(pullRequests ?? []).flatMap(pullRequestItem),
    ...stepItems(runs, sessions),
    // Apart, because what a run does is not a sign that the person followed another conversation.
    ...[inRun, others].flatMap((some) => sessionItems(some, now, dismissed)),
  ].sort((a, b) => PRIORITY[a.status] - PRIORITY[b.status] || b.since - a.since);
  const activity = [
    ...sessions.map((session) => session.lastActivity),
    ...(pullRequests ?? []).map((pr) => pr.updatedAt),
  ];
  return {
    project,
    status: items[0]?.status ?? "idle",
    items,
    sessions,
    lastActivity: activity.length > 0 ? Math.max(...activity) : null,
    knowsPullRequests: pullRequests !== null,
    githubNotice,
  };
}

export function sortBoards(boards: ProjectBoard[]): ProjectBoard[] {
  return [...boards].sort(
    (a, b) =>
      PRIORITY[a.status] - PRIORITY[b.status] ||
      (b.lastActivity ?? 0) - (a.lastActivity ?? 0) ||
      a.project.name.localeCompare(b.project.name),
  );
}

/** What the person has to act on, in all projects: verified PRs first, then the longest wait. */
export function waitingItems(boards: ProjectBoard[]): { project: Project; item: Item }[] {
  return boards
    .flatMap(({ project, items }) => items.map((item) => ({ project, item })))
    .filter(({ item }) => item.status === "waiting")
    .sort(
      (a, b) =>
        Number(b.item.verified ?? false) - Number(a.item.verified ?? false) ||
        a.item.since - b.item.since,
    );
}

function pullRequestItem(pr: PullRequest): Item[] {
  if (pr.isDraft) return [];
  const verdict = pullRequestVerdict(pr);
  return [
    {
      id: `pr-${pr.number}`,
      ...verdict,
      title: `#${pr.number} ${pr.title}`,
      since: pr.updatedAt,
      action: { kind: "open", url: pr.url },
    },
  ];
}

function pullRequestVerdict(pr: PullRequest): Pick<Item, "status" | "reason" | "verified"> {
  if (pr.hasConflict) return { status: "problem", reason: "PR has a conflict" };
  switch (pr.checks) {
    case "red":
      return { status: "problem", reason: "CI failed" };
    case "running":
      return { status: "working", reason: "CI running" };
    case "green":
      return { status: "waiting", ...review("CI green", pr.verification) };
    case "none":
      return { status: "waiting", ...review("PR without CI", pr.verification) };
  }
}

function review(ci: string, verification: Verification): Pick<Item, "reason" | "verified"> {
  switch (verification) {
    case "verified":
      return { reason: `Verified, ${ci}, needs your review`, verified: true };
    case "expired":
      return { reason: `${ci}, but its latest commit was not verified` };
    case "none":
      return { reason: `${ci}, needs your review` };
  }
}

/** The agents of a run that wait for the person, or that have no session to show yet. */
function stepItems(runs: Run[], sessions: Session[]): Item[] {
  const run = activeRun({ runs });
  return (run?.steps ?? []).flatMap((step): Item[] => {
    const verdict = stepVerdict(step, sessionOf(step, sessions) !== null);
    if (!run || !verdict) return [];
    return [
      {
        id: `step-${step.id}`,
        ...verdict,
        title: stepTitle(run, step),
        since: step.endedAt ?? step.startedAt ?? run.startedAt,
        action: { kind: "factory", stepId: step.id },
      },
    ];
  });
}

function stepVerdict(
  { state, error, resumesAt, atCeiling }: Step,
  hasSession: boolean,
): Pick<Item, "status" | "reason"> | null {
  switch (state) {
    case "approval":
      return { status: "waiting", reason: "Its result needs your approval" };
    case "choice":
      return { status: "waiting", reason: "Choose where its result goes" };
    case "failed":
      return {
        status: "waiting",
        reason: atCeiling ? "Asks if this run should go on" : toTitle(`Could not finish: ${error}`),
      };
    case "paused":
      // It is not for the person to solve, and goes on without them.
      return {
        status: "working",
        reason: `Paused by the usage limit until ${timeOfDay(resumesAt ?? 0)}`,
      };
    case "starting":
    case "working":
      return hasSession ? null : { status: "working", reason: "Starting" };
    default:
      return null;
  }
}

const stepTitle = ({ task, factory }: Run, { agentId }: Step) =>
  toTitle(`${factory.agents.find(({ id }) => id === agentId)?.name}: ${task}`);

const stepOf = (session: Session, { steps }: Run) =>
  steps.find((step) => sessionOf(step, [session]) !== null);

/**
 * What the agent got is long. The title says only who it is and the task. And one that just went on
 * after a usage limit still looks stopped by it, which would call the person for nothing.
 */
function asInRun(session: Session, runs: Run[], now: number): Session {
  for (const run of runs) {
    const step = stepOf(session, run);
    if (!step) continue;
    const isAtWork = step.state === "starting" || step.state === "working";
    const isGoingOn = isAtWork && session.limit && now - (step.startedAt ?? 0) < GOING_ON_MS;
    return {
      ...session,
      title: stepTitle(run, step),
      ...(isGoingOn && { state: "working", limit: undefined }),
    };
  }
  return session;
}

/**
 * In a run, what ends goes to the next agent and not to the person. Only the last result of a run
 * that got to its end is for them.
 */
function isCovered(session: Session, runs: Run[]): boolean {
  const isOver = session.state === "finished" || session.state === "stalled";
  return runs.some((run) => {
    const step = stepOf(session, run);
    // A limit that the run knows about is not a question for the person.
    if (!isOver && !(session.limit && step?.state !== "working")) return false;
    const last = [...run.steps].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))[0];
    return step !== undefined && (run.endedAt === null || run.stopped || step !== last);
  });
}

function sessionItems(sessions: Session[], now: number, dismissed: Dismissed): Item[] {
  const recent = sessions
    .filter((session) => now - session.lastActivity < SESSION_RELEVANT_MS)
    .sort((a, b) => b.lastActivity - a.lastActivity);

  return recent.flatMap((session, index): Item[] => {
    // Only the project's most recent session asks for attention because it finished.
    // Earlier ones have already been followed by another conversation.
    if (session.state === "finished" && index > 0) return [];
    // Checked after the rule above, so dismissing it does not bring up an earlier one.
    if (session.lastActivity <= (dismissed[session.id] ?? 0)) return [];
    return [
      {
        id: `session-${session.id}`,
        ...sessionVerdict(session),
        title: session.title,
        since: session.lastActivity,
        action: { kind: "resume", session },
      },
    ];
  });
}

function sessionVerdict({ state, provider }: Session): Pick<Item, "status" | "reason"> {
  switch (state) {
    case "question":
      return { status: "waiting", reason: `${provider} needs your answer` };
    case "permission":
      return { status: "waiting", reason: `${provider} asks for permission` };
    case "finished":
      return { status: "waiting", reason: `${provider} ended its turn` };
    case "working":
      return { status: "working", reason: `${provider} working` };
    case "stalled":
      return { status: "problem", reason: `${provider} went quiet before finishing` };
  }
}
