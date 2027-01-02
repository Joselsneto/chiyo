import type { Session, SessionState } from "../domain/types";
import {
  isRecord,
  parseRecord,
  shellQuote,
  STALLED_AFTER_MS,
  toTitle,
  type LiveStates,
  type RawSession,
} from "./shared";

/**
 * Reads the sessions Claude Code writes to ~/.claude/projects.
 *
 * That format is undocumented and can change between versions. So everything that
 * depends on it lives in this file, and a line that cannot be understood is
 * ignored instead of taking the board down.
 */

/** What a running session can be stopped on that is a yes or no to an action. */
const PERMISSION_WAITS = new Set(["permission prompt", "sandbox request", "worker request"]);

/** A subagent that wrote more recently than this is still working. */
const SUBAGENT_ACTIVE_MS = 2 * 60 * 1000;

const QUESTION_TOOLS = new Set(["AskUserQuestion", "ExitPlanMode"]);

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

/**
 * Reads `claude agents --json`, the documented way to know what each running session is doing:
 * https://code.claude.com/docs/en/agent-view#read-session-state-from-a-script
 */
export function parseLiveStates(output: string): LiveStates {
  const agents: unknown = JSON.parse(output);
  const states = new Map<string, SessionState>();
  for (const agent of Array.isArray(agents) ? agents : []) {
    const state = isRecord(agent) && liveState(agent);
    if (state && typeof agent.sessionId === "string") states.set(agent.sessionId, state);
  }
  return states;
}

function liveState({ status, state, waitingFor }: Record<string, unknown>): SessionState | null {
  if (status === "waiting") {
    return PERMISSION_WAITS.has(String(waitingFor)) ? "permission" : "question";
  }
  // Only background sessions have `state`. It tells apart an idle process that is between two
  // steps of its work, or that needs the person for something like an expired login.
  if (status === "busy" || state === "working") return "working";
  if (state === "blocked") return "question";
  return status === "idle" ? "finished" : null;
}

export function parseSession(raw: RawSession, now: number, live: LiveStates): Session | null {
  const records = raw.lines.map(parseRecord).filter((record) => record !== null);
  const entries = records.flatMap(toEntry);
  const last = entries.at(-1);
  if (!last) return null;

  const lastActivity = Math.max(raw.modifiedMs, raw.subagentModifiedMs ?? 0);
  const branch = entries.findLast((entry) => entry.gitBranch)?.gitBranch ?? null;
  return {
    id: raw.id,
    provider: "Claude Code",
    state: sessionState(entries, last, raw, now, live.get(raw.id)),
    title: sessionTitle(records) ?? branch ?? "Untitled session",
    branch,
    lastActivity,
    resumeCommand: `cd ${shellQuote(raw.cwd)} && claude --resume ${raw.id}`,
  };
}

function sessionState(
  entries: Entry[],
  last: Entry,
  raw: RawSession,
  now: number,
  live: SessionState | undefined,
): SessionState {
  if (live && live !== "finished") return live;

  const pending = pendingTools(entries);
  if (!live && pending.some((block) => QUESTION_TOOLS.has(block.name ?? ""))) return "question";

  const subagentActive =
    raw.subagentModifiedMs !== null && now - raw.subagentModifiedMs < SUBAGENT_ACTIVE_MS;
  if (subagentActive) return "working";

  const turnEnded =
    live === "finished" ||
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

/**
 * In a long conversation the request itself is too far back to be read. Claude Code keeps
 * repeating it near the end of the file, in `last-prompt` lines.
 */
function sessionTitle(records: Record<string, unknown>[]): string | null {
  const text = records
    .flatMap((data) => (data.type === "last-prompt" ? data.lastPrompt : toEntry(data).map(promptText)))
    .findLast((value) => typeof value === "string");
  return text ? toTitle(text) : null;
}

/** Text typed by the person. Internal messages come inside tags or brackets. */
function promptText(entry: Entry): string | null {
  if (entry.type !== "user") return null;
  const text = entry.blocks.find((block) => block.type === "text")?.text?.trim();
  return text && !/^[<[]/.test(text) ? text : null;
}

function toEntry(data: Record<string, unknown>): Entry[] {
  if (data.isSidechain === true || data.isMeta === true) return [];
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
