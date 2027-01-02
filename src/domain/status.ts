import type { Dismissed, Item, Project, ProjectBoard, PullRequest, Session, Status } from "./types";

/** A session with no news for longer than this no longer counts as pending. */
export const SESSION_RELEVANT_MS = 24 * 60 * 60 * 1000;

const PRIORITY: Record<Status, number> = { waiting: 0, problem: 1, working: 2, idle: 3 };

export function buildBoard(
  project: Project,
  sessions: Session[],
  pullRequests: PullRequest[],
  githubNotice: string | null,
  now: number,
  dismissed: Dismissed = {},
): ProjectBoard {
  const items = [
    ...pullRequests.flatMap(pullRequestItem),
    ...sessionItems(sessions, now, dismissed),
  ].sort((a, b) => PRIORITY[a.status] - PRIORITY[b.status] || b.since - a.since);
  const activity = [
    ...sessions.map((session) => session.lastActivity),
    ...pullRequests.map((pr) => pr.updatedAt),
  ];
  return {
    project,
    status: items[0]?.status ?? "idle",
    items,
    lastActivity: activity.length > 0 ? Math.max(...activity) : null,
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

function pullRequestVerdict(pr: PullRequest): Pick<Item, "status" | "reason"> {
  if (pr.hasConflict) return { status: "problem", reason: "PR has a conflict" };
  switch (pr.checks) {
    case "red":
      return { status: "problem", reason: "CI failed" };
    case "running":
      return { status: "working", reason: "CI running" };
    case "green":
      return { status: "waiting", reason: "CI green, needs your review" };
    case "none":
      return { status: "waiting", reason: "PR without CI, needs your review" };
  }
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
