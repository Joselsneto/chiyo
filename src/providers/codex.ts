import type { Session, SessionState } from "../domain/types";
import {
  isRecord,
  parseRecord,
  shellQuote,
  STALLED_AFTER_MS,
  toTitle,
  type RawSession,
} from "./shared";

/**
 * Reads the sessions Codex writes to ~/.codex/sessions.
 *
 * Like Claude Code's, the format is undocumented: what is known about it is in
 * punk-records/codex-sessions.md, and a line that cannot be understood is ignored.
 */

const TURN_START = "task_started";
const TURN_END = new Set<unknown>(["task_complete", "turn_aborted"]);
const QUESTION_TOOL = "request_user_input";
/** The desktop app lists attached files before the request itself. */
const REQUEST_HEADING = "## My request for Codex:";

interface Entry {
  type: unknown;
  payload: Record<string, unknown>;
}

export function parseSession(raw: RawSession, now: number): Session | null {
  const entries = raw.lines.flatMap(parseLine);
  // The header alone, without any turn, is not a conversation yet.
  if (entries.every((entry) => entry.type === "session_meta")) return null;

  const branch = entries.map((entry) => branchOf(entry, raw.id)).findLast(Boolean) ?? null;
  const request = entries.map(requestText).findLast(Boolean);
  return {
    id: raw.id,
    provider: "Codex",
    state: sessionState(entries, raw, now),
    title: request ? toTitle(request) : (branch ?? "Untitled session"),
    branch,
    lastActivity: raw.modifiedMs,
    resumeCommand: `cd ${shellQuote(raw.cwd)} && codex resume ${raw.id}`,
    reply: null,
  };
}

function sessionState(entries: Entry[], raw: RawSession, now: number): SessionState {
  // Without any mark the turn started before these lines, so it is still running.
  const lastMark = entries.findLastIndex(
    ({ type, payload }) =>
      type === "event_msg" && (payload.type === TURN_START || TURN_END.has(payload.type)),
  );
  // Commands left in the background still write after the end, so the last line proves nothing.
  if (TURN_END.has(entries[lastMark]?.payload.type)) return "finished";
  if (hasOpenQuestion(entries.slice(lastMark + 1))) return "question";
  return now - raw.modifiedMs < STALLED_AFTER_MS ? "working" : "stalled";
}

function hasOpenQuestion(turn: Entry[]): boolean {
  const answered = new Set(
    turn
      .filter(({ payload }) => payload.type === "function_call_output")
      .map(({ payload }) => payload.call_id),
  );
  return turn.some(
    ({ payload }) =>
      payload.type === "function_call" &&
      payload.name === QUESTION_TOOL &&
      !answered.has(payload.call_id),
  );
}

/** Text typed by the person. Context added by Codex has the same role, but comes inside tags. */
function requestText({ type, payload }: Entry): string | null {
  if (type !== "response_item" || payload.type !== "message" || payload.role !== "user") return null;
  if (!Array.isArray(payload.content)) return null;
  for (const part of payload.content) {
    if (!isRecord(part) || typeof part.text !== "string") continue;
    const text = part.text.split(REQUEST_HEADING).at(-1)?.trim();
    if (text && !/^(<|# AGENTS\.md instructions)/.test(text)) return text;
  }
  return null;
}

/** A fork also carries its parent's headers, so only the session's own count. */
function branchOf({ type, payload }: Entry, id: string): string | null {
  if (type !== "session_meta" || payload.id !== id || !isRecord(payload.git)) return null;
  return typeof payload.git.branch === "string" ? payload.git.branch : null;
}

function parseLine(line: string): Entry[] {
  const data = parseRecord(line);
  return data && isRecord(data.payload) ? [{ type: data.type, payload: data.payload }] : [];
}
