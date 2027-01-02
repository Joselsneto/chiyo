import type { Session } from "../domain/types";
import { findReply, parseSession as parseClaudeCode } from "./claude-code";
import { parseSession as parseCodex } from "./codex";
import type { LiveSessions, RawSession } from "./shared";

export { parseLiveSessions, sendReply } from "./claude-code";
export type { LiveSessions, RawSession };

const PARSERS = { "claude-code": parseClaudeCode, codex: parseCodex };
const REPLIES = { "claude-code": findReply, codex: () => null };

/**
 * Large metadata can fill all the lines that were read, for as long as a reply takes to arrive.
 * Only then is it worth reading more of the file.
 */
export async function readSession(
  raw: RawSession,
  now: number,
  live: LiveSessions | null,
  readFurther: (file: string) => Promise<string[]>,
): Promise<Session | null> {
  const session = parseSession(raw, now, live);
  if (session) return session;
  // The file may be gone by now. If so, there is no session.
  const lines = await readFurther(raw.file).catch(() => []);
  return parseSession({ ...raw, lines }, now, live);
}

/**
 * A session its provider cannot make sense of is left out, without hiding the others.
 * `live` is null when it is not known which sessions are running.
 */
export function parseSession(
  raw: RawSession,
  now: number,
  live: LiveSessions | null,
): Session | null {
  try {
    const session = PARSERS[raw.provider](raw, now, live?.states ?? new Map());
    return (
      session && {
        ...session,
        // Two providers could use the same id.
        id: `${raw.provider}-${session.id}`,
        reply: REPLIES[raw.provider](raw, session.state, live),
      }
    );
  } catch {
    return null;
  }
}
