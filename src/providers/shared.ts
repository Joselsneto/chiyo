import type { Message, Session, SessionState, Transcript } from "../domain/types";

/** What the Rust side delivers for each session file, whoever wrote it. */
export interface RawSession {
  provider: Transcript["format"];
  id: string;
  cwd: string;
  cwdExists: boolean;
  /** Where it was read from, to read more of it. */
  file: string;
  modifiedMs: number;
  /** Last write by a subagent of this session, if any. */
  subagentModifiedMs: number | null;
  /** Last complete lines of the file. */
  lines: string[];
}

/** What a file alone can tell. The rest depends on what is running now. */
export type ParsedSession = Omit<Session, "cwd" | "reply" | "transcript">;

/** A message before it has a place in the conversation. */
export type Said = Omit<Message, "id">;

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

/** The fields that say the most about what a tool did, in any provider. The first one found wins. */
const DETAILS = ["command", "cmd", "file_path", "path", "url", "pattern", "query", "skill", "description"];

/** A tool call in short form. */
export function describeAction(name: string, input: unknown): string {
  const detail = isRecord(input) && DETAILS.map((key) => input[key]).find(Boolean);
  const text = Array.isArray(detail) ? detail.join(" ") : detail;
  return typeof text === "string" ? `${name}: ${text}` : name;
}

/** The questions of a tool that asks the person something, with the options of each one. */
export function questionsIn(input: unknown): string | null {
  if (!isRecord(input) || !Array.isArray(input.questions)) return null;
  const questions = input.questions.filter(isRecord).map(({ question, options }) => {
    const labels = Array.isArray(options) ? options.filter(isRecord) : [];
    return [question, ...labels.map(({ label }) => `- ${label}`)].join("\n");
  });
  return questions.join("\n\n") || null;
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
