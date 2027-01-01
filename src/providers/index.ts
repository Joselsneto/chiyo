import type { Session } from "../domain/types";
import { parseSession as parseClaudeCode } from "./claude-code";
import { parseSession as parseCodex } from "./codex";
import type { RawSession } from "./shared";

export type { RawSession };

const PARSERS = { "claude-code": parseClaudeCode, codex: parseCodex };

/** A session its provider cannot make sense of is left out, without hiding the others. */
export function parseSession(raw: RawSession, now: number): Session | null {
  try {
    const session = PARSERS[raw.provider](raw, now);
    // Two providers could use the same id.
    return session && { ...session, id: `${raw.provider}-${session.id}` };
  } catch {
    return null;
  }
}
