import type { Session, SessionState } from "../domain/types";

/**
 * Reads the sessions Claude Code writes to ~/.claude/projects.
 *
 * That format is undocumented and can change between versions. So everything that
 * depends on it lives in this file, and a line that cannot be understood is
 * ignored instead of taking the board down.
 */

/** What the Rust side delivers for each session file. */
export interface RawSession {
  id: string;
  cwd: string;
  modifiedMs: number;
  /** Last write by a subagent of this session, if any. */
  subagentModifiedMs: number | null;
  /** Last complete lines of the file. */
  lines: string[];
}

/** Silence longer than this, in the middle of a task, is treated as stalled. */
export const STALLED_AFTER_MS = 10 * 60 * 1000;
/** A subagent that wrote more recently than this is still working. */
const SUBAGENT_ACTIVE_MS = 2 * 60 * 1000;

const QUESTION_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"]);
const TITLE_LIMIT = 90;

interface Block {
  type: string;
  text?: string;
  name?: string;
  id?: string;
  tool_use_id?: string;
}

interface Entry {
  type: "user" | "assistant";
  gitBranch?: string;
  blocks: Block[];
}

export function parseSession(raw: RawSession, now: number): Session | null {
  const entries = raw.lines.flatMap(parseLine);
  const last = entries.at(-1);
  if (!last) return null;

  const lastActivity = Math.max(raw.modifiedMs, raw.subagentModifiedMs ?? 0);
  const branch = entries.findLast((entry) => entry.gitBranch)?.gitBranch ?? null;
  return {
    id: raw.id,
    state: sessionState(entries, last, raw, now),
    title: sessionTitle(entries) ?? branch ?? "Untitled session",
    branch,
    lastActivity,
    resumeCommand: `cd ${shellQuote(raw.cwd)} && claude --resume ${raw.id}`,
  };
}

function sessionState(entries: Entry[], last: Entry, raw: RawSession, now: number): SessionState {
  const pending = pendingTools(entries);
  if (pending.some((block) => QUESTION_TOOLS.has(block.name ?? ""))) return "question";

  const subagentActive =
    raw.subagentModifiedMs !== null && now - raw.subagentModifiedMs < SUBAGENT_ACTIVE_MS;
  if (subagentActive) return "working";

  const turnEnded =
    (last.type === "assistant" && pending.length === 0) || wasInterrupted(last);
  if (turnEnded) return "finished";

  const quietFor = now - Math.max(raw.modifiedMs, raw.subagentModifiedMs ?? 0);
  return quietFor < STALLED_AFTER_MS ? "working" : "stalled";
}

/** Tool calls from the last reply that have no result yet. */
function pendingTools(entries: Entry[]): Block[] {
  const answered = new Set(
    entries.flatMap((entry) => entry.blocks.map((block) => block.tool_use_id)),
  );
  // A new user message closes any call made before it.
  const lastPrompt = entries.findLastIndex((entry) => promptText(entry) !== null);
  return entries
    .slice(lastPrompt + 1)
    .flatMap((entry) => entry.blocks)
    .filter((block) => block.type === "tool_use" && !answered.has(block.id));
}

function wasInterrupted(entry: Entry): boolean {
  return entry.blocks.some((block) => block.text?.startsWith("[Request interrupted by user"));
}

function sessionTitle(entries: Entry[]): string | null {
  const text = entries.map(promptText).findLast((value) => value !== null);
  if (!text) return null;
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > TITLE_LIMIT ? `${line.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : line;
}

/** Text typed by the person. Internal messages come inside tags or brackets. */
function promptText(entry: Entry): string | null {
  if (entry.type !== "user") return null;
  const text = entry.blocks.find((block) => block.type === "text")?.text?.trim();
  return text && !/^[<[]/.test(text) ? text : null;
}

function parseLine(line: string): Entry[] {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return [];
  }
  if (!isRecord(data) || data.isSidechain === true || data.isMeta === true) return [];
  if (data.type !== "user" && data.type !== "assistant") return [];
  if (!isRecord(data.message)) return [];
  return [
    {
      type: data.type,
      gitBranch: typeof data.gitBranch === "string" ? data.gitBranch : undefined,
      blocks: toBlocks(data.message.content),
    },
  ];
}

function toBlocks(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  return content.filter((block): block is Block => isRecord(block) && typeof block.type === "string");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
