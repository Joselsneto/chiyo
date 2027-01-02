import type { SessionState } from "../domain/types";

/** What the Rust side delivers for each session file, whoever wrote it. */
export interface RawSession {
  provider: "claude-code" | "codex";
  id: string;
  cwd: string;
  /** Where it was read from, to read more of it. */
  file: string;
  modifiedMs: number;
  /** Last write by a subagent of this session, if any. */
  subagentModifiedMs: number | null;
  /** Last complete lines of the file. */
  lines: string[];
}

/**
 * What the providers themselves say their running sessions are doing, by session id.
 * A session that is not here is judged by its file.
 */
export type LiveStates = ReadonlyMap<string, SessionState>;

export interface LiveSessions {
  states: LiveStates;
  /** Running on their own, without belonging to a window. */
  background: ReadonlySet<string>;
  /** Stopped on a question or a permission request. */
  waiting: ReadonlySet<string>;
  /** Running in a terminal or another app, which would not notice an answer sent from here. */
  openElsewhere: ReadonlySet<string>;
}

/** Silence longer than this, in the middle of a task, is treated as stalled. */
export const STALLED_AFTER_MS = 10 * 60 * 1000;

const TITLE_LIMIT = 90;

/** A whole request squeezed into one short line. */
export function toTitle(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : line;
}

/** The line's JSON object, or null if it is broken or something else. */
export function parseRecord(line: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(line);
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
