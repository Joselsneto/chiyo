import { SESSION_RELEVANT_MS } from "./status";
import type { Session } from "./types";

/**
 * Everything that runs or ran in a project, most recent first. `current` is read more often than
 * `past`, so it wins when a session is in both.
 */
export function groupSessions(
  current: Session[],
  past: Session[],
  now: number,
): { running: Session[]; before: Session[] } {
  const byId = new Map([...past, ...current].map((session) => [session.id, session]));
  const sessions = [...byId.values()].sort((a, b) => b.lastActivity - a.lastActivity);
  return {
    running: sessions.filter((session) => isRunning(session, now)),
    before: sessions.filter((session) => !isRunning(session, now)),
  };
}

function isRunning({ state, lastActivity }: Session, now: number): boolean {
  // A session closed without answering its question looks like this forever.
  if (state === "question") return now - lastActivity < SESSION_RELEVANT_MS;
  return state === "working" || state === "permission";
}
