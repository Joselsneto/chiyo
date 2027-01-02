import { SESSION_RELEVANT_MS } from "./status";
import type { Dismissed, Session } from "./types";

/**
 * Marks the session as seen up to the activity that was on screen, not up to the time of the
 * click: anything newer was never seen and must bring it back.
 * Entries too old to appear on the board are dropped, so the record does not grow forever.
 */
export function dismiss(dismissed: Dismissed, session: Session, now: number): Dismissed {
  const recent = Object.entries(dismissed).filter(([, seen]) => now - seen < SESSION_RELEVANT_MS);
  return { ...Object.fromEntries(recent), [session.id]: session.lastActivity };
}

/** Losing the record only brings rows back, so a broken one counts as empty. */
export function parseDismissed(text: string | null): Dismissed {
  try {
    return JSON.parse(text ?? "{}") ?? {};
  } catch {
    return {};
  }
}
