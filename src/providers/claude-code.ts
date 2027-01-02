import type { Choice, Chosen, Limit, Reply, Session, SessionState } from "../domain/types";
import { toTitle } from "../domain/title";
import {
  describeAction,
  isRecord,
  parseRecord,
  questionsIn,
  shellQuote,
  STALLED_AFTER_MS,
  type LiveSessions,
  type LiveStates,
  type ParsedSession,
  type Picked,
  type RawSession,
  type Said,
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
  input?: unknown;
  tool_use_id?: string;
}

interface Entry {
  type: "user" | "assistant";
  gitBranch?: string;
  blocks: Block[];
  limit?: Session["limit"];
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

export function parseSession(raw: RawSession, now: number, live: LiveStates): ParsedSession | null {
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
    limit: last.limit,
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
  const blocks = toBlocks(data.message.content);
  return [
    {
      type: data.type,
      gitBranch: typeof data.gitBranch === "string" ? data.gitBranch : undefined,
      blocks,
      limit: toLimit(data, blocks[0]?.text),
    },
  ];
}

/** Other errors, even "too many requests", do not say when to try again. */
function toLimit({ apiError, quotaLimits }: Record<string, unknown>, text = ""): Session["limit"] {
  if (apiError !== "usage_limit_reached" || !isRecord(quotaLimits)) return undefined;
  const { resetsAt } = quotaLimits;
  return typeof resetsAt === "number" ? { text, endsAt: resetsAt * 1000 } : undefined;
}

/**
 * Reads Claude Code's answer to `get_usage`, which is undocumented. Empty if the person has no plan
 * with limits, such as with an API key, or if the answer is not understood.
 */
export function parseLimits(output: string): Limit[] {
  // From the line to `rate_limits.limits`. Other lines do not have it.
  const path = ["response", "response", "rate_limits", "limits"];
  const found = output
    .split("\n")
    .map((line) => path.reduce<unknown>((at, key) => (isRecord(at) ? at[key] : null), parseRecord(line)))
    .find(Array.isArray);
  return (found ?? []).flatMap((limit) => {
    const name = isRecord(limit) && limitName(limit);
    if (!name || typeof limit.percent !== "number") return [];
    const renewsAt = typeof limit.resets_at === "string" ? Date.parse(limit.resets_at) : NaN;
    return [
      {
        name,
        percentLeft: Math.max(0, 100 - Math.round(limit.percent)),
        renewsAt: Number.isNaN(renewsAt) ? null : renewsAt,
      },
    ];
  });
}

/** Not "session", as Claude Code calls the first one, because here that is a conversation. */
function limitName({ kind, scope }: Record<string, unknown>): string | null {
  if (kind === "session") return "5 hours";
  if (kind === "weekly_all") return "Week";
  const model = kind === "weekly_scoped" && isRecord(scope) && isRecord(scope.model) && scope.model;
  return model && typeof model.display_name === "string" ? `Week, ${model.display_name}` : null;
}

function toBlocks(content: unknown): Block[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  return content.filter((block): block is Block => isRecord(block) && typeof block.type === "string");
}

export function parseLiveSessions(output: string): LiveSessions {
  const agents: unknown = JSON.parse(output);
  const background = new Set<string>();
  const waiting = new Set<string>();
  const openElsewhere = new Set<string>();
  for (const agent of Array.isArray(agents) ? agents : []) {
    if (!isRecord(agent) || typeof agent.sessionId !== "string") continue;
    (agent.kind === "background" ? background : openElsewhere).add(agent.sessionId);
    if (agent.status === "waiting") waiting.add(agent.sessionId);
  }
  return { states: parseLiveStates(output), background, waiting, openElsewhere };
}

export function findReply(
  raw: RawSession,
  state: SessionState,
  live: LiveSessions | null,
): Session["reply"] {
  if (!raw.cwdExists) return "folder-gone";
  // Without knowing who has it open, an answer could split the conversation in two.
  if (!live) return "unknown";
  if (live.openElsewhere.has(raw.id)) return "open-elsewhere";
  if (state === "working") return "working";
  // Claude Code does not always write what it is asking for to the file. An answer from here
  // would then reach an agent that does not remember asking.
  if (live.waiting.has(raw.id) && !isAsking(raw.lines)) return "terminal-only";
  return { id: raw.id, cwd: raw.cwd };
}

/** One that is open in a window belongs to it, and one with something at work is not idle. */
export const isIdle = (id: string, state: SessionState, live: LiveSessions | null): boolean =>
  state === "finished" && !!live?.background.has(id) && !live.openElsewhere.has(id);

/** Whether the file has an action or a question without an answer since the last text in it. */
function isAsking(lines: string[]): boolean {
  const entries = lines.flatMap((line) => toEntry(parseRecord(line) ?? {}));
  const lastText = entries.findLastIndex(({ blocks }) => blocks.some(({ type }) => type === "text"));
  return pendingTools(entries.slice(Math.max(lastText, 0))).length > 0;
}

/** What a line adds to the conversation, if anything. */
export function parseMessages(line: string): Said[] {
  const data = parseRecord(line);
  if (!data || data.isCompactSummary === true) return [];
  const { attachment } = data;
  // Typed while the agent was working.
  if (isRecord(attachment) && attachment.type === "queued_command") {
    return attachment.commandMode === "prompt" && attachment.isMeta !== true
      ? fromPerson(toBlocks(attachment.prompt), attachment.origin)
      : [];
  }
  return toEntry(data).flatMap(({ type, blocks }) =>
    type === "assistant"
      ? blocks.flatMap((block) => fromAgent(block, endsTurn(data.message)))
      : [...fromPerson(blocks, data.origin), ...answers(data.toolUseResult)],
  );
}

/** An error, such as a usage limit, is written as if the agent had said it, by a made-up model. */
function endsTurn(message: unknown): boolean {
  return isRecord(message) && message.stop_reason === "end_turn" && message.model !== "<synthetic>";
}

function fromAgent({ type, text, name = "Tool", input }: Block, isLast: boolean): Said[] {
  if (type === "text" && text?.trim()) {
    return [{ from: "agent", text: text.trim(), ...(isLast && { endsTurn: true }) }];
  }
  if (type !== "tool_use") return [];
  const plan = isRecord(input) && typeof input.plan === "string" ? input.plan : null;
  const asked = QUESTION_TOOLS.has(name) ? (questionsIn(input) ?? plan) : null;
  return [asked ? { from: "agent", text: asked } : { from: "action", text: describeAction(name, input) }];
}

function fromPerson(blocks: Block[], origin: unknown): Said[] {
  const said = blocks.flatMap(({ type, text }) => {
    if (type === "image") return ["[image]"];
    return type === "text" && text ? (typedText(text, origin) ?? []) : [];
  });
  if (said.length > 0) return [{ from: "person", text: said.join("\n\n") }];
  return wasInterrupted({ type: "user", blocks }) ? [{ from: "action", text: "Interrupted by you" }] : [];
}

/** What the person typed, without what Claude Code puts around it. Null if it was not them. */
function typedText(text: string, origin: unknown): string | null {
  const inside = (tag: string) => new RegExp(`<${tag}>([^]*?)</${tag}>`).exec(text)?.[1]?.trim();
  const isInternal = isRecord(origin) && origin.kind !== "human";
  if (isInternal) return null;
  const typed = text.replace(/<system-reminder>[^]*?<\/system-reminder>/g, "").trim();
  if (/^<command-(name|message)>/.test(typed)) {
    return `${inside("command-name") ?? ""} ${inside("command-args") ?? ""}`.trim() || null;
  }
  if (typed.startsWith("<bash-input>")) return `! ${inside("bash-input")}`;
  // Older versions do not say who wrote it, but what is internal comes inside tags or brackets.
  return typed && (isRecord(origin) || !/^[<[]/.test(typed)) ? typed : null;
}

/** What the person picked when the agent asked. */
function answers(result: unknown): Said[] {
  if (!isRecord(result) || !isRecord(result.answers)) return [];
  const text = Object.values(result.answers).join("\n");
  return text ? [{ from: "person", text }] : [];
}

const COUNTED = ["input_tokens", "cache_creation_input_tokens", "output_tokens"];
const callFields = (id: string, call: string) => [
  id,
  `${call}/stop_reason`,
  ...COUNTED.map((name) => `${call}/usage/${name}`),
];

/** Where the tokens are, for `countTokens`. */
export const TOKENS: Picked = {
  marks: ['"usage":', '"sent":', '"compact_boundary"'],
  fields: [
    "/subtype",
    "/attachment/sent/model",
    ...callFields("/message/id", "/message"),
    // The summary of a conversation that got too long is a call of its own.
    ...callFields("/attachment/came/requestId", "/attachment/came"),
  ],
};

/**
 * The tokens that were read for the first time or written. What is read again from the cache at
 * each step was 36 times all the rest in 267 real sessions, and would say nothing about the work.
 * Null if any of it is missing: a smaller number would look right.
 */
export function countTokens(lines: unknown[][]): number | null {
  // Each block of a message repeats its id and its usage. Only the last one is sure to be final.
  const calls = new Map<unknown, unknown[]>();
  let summaries = 0;
  let sent = 0;
  let answered = 0;
  const width = COUNTED.length + 2;
  for (const [subtype, asked, ...rest] of lines) {
    const [id, ...message] = rest.slice(0, width);
    const [requestId, ...summary] = rest.slice(width);
    if (subtype === "compact_boundary") summaries++;
    if (asked) sent++;
    if (summary[0]) answered++;
    if (id && (message[0] || !calls.has(id))) calls.set(id, message);
    if (requestId) calls.set(requestId, summary);
  }
  // Versions before 2.1.345 do not say what a summary spent, and an interrupted one never does.
  if (calls.size === 0 || Math.max(summaries, sent) > answered) return null;
  let total = 0;
  for (const [stopReason, ...counts] of calls.values()) {
    if (!stopReason) return null;
    for (const count of counts) {
      if (typeof count !== "number") return null;
      total += count;
    }
  }
  return total;
}

/** What `claude --help` lists for `--model` and `--effort`. An alias is always the latest model. */
export const START_CHOICES: Choice[] = [
  {
    id: "model",
    label: "Model",
    options: [
      { value: "haiku", label: "Haiku" },
      { value: "sonnet", label: "Sonnet" },
      { value: "opus", label: "Opus" },
      { value: "fable", label: "Fable" },
    ],
  },
  {
    id: "effort",
    label: "Effort",
    options: [
      { value: "low", label: "Low" },
      { value: "medium", label: "Medium" },
      { value: "high", label: "High" },
      { value: "xhigh", label: "Extra high" },
      { value: "max", label: "Max" },
    ],
  },
];

/** Claude Code ignores an effort it does not know and starts anyway, so it is refused here. */
export function checkChosen(chosen: Chosen): Chosen {
  for (const [id, value] of Object.entries(chosen)) {
    const choice = START_CHOICES.find((one) => one.id === id);
    if (!choice?.options.some((option) => option.value === value)) {
      throw `Claude Code has no ${id} called "${value}". Nothing was sent.`;
    }
  }
  return chosen;
}

/** Losing the last choice only brings back the defaults, so a broken one counts as none. */
export function parseChosen(text: string | null): Chosen {
  try {
    return checkChosen(JSON.parse(text ?? "{}") ?? {});
  } catch {
    return {};
  }
}

/** The first 8 digits of the id of the session that got the prompt, from what `--bg` printed. */
export function startedSession(output: string): string | null {
  return /^backgrounded\W+([0-9a-f]{8})/m.exec(output)?.[1] ?? null;
}

/** The commands `sendReply` needs, which only the computer can run. */
export interface ClaudeCli {
  live(): Promise<LiveSessions | null>;
  stop(id: string): Promise<void>;
  /** Returns what the command printed. */
  resume(reply: Reply, prompt: string): Promise<string>;
}

/** Throws if it may still be running. One whose process already ended has nothing to stop. */
export async function stopSession(
  id: string,
  { live, stop }: Pick<ClaudeCli, "live" | "stop">,
): Promise<void> {
  try {
    await stop(id);
  } catch (cause) {
    const running = await live();
    const isIt = (one: string) => one.startsWith(id);
    if (!running || [...running.background, ...running.openElsewhere].some(isIt)) throw cause;
  }
}

/** After `claude stop`, a session open with `claude attach` still counts as running for a while. */
const EXIT_MS = 2000;

/** Continues the same conversation, or throws the reason why not in plain language. */
export async function sendReply(
  reply: Reply,
  prompt: string,
  cli: ClaudeCli,
  exitMs = EXIT_MS,
): Promise<void> {
  const { id } = reply;
  // The board can be some seconds old.
  const live = await cli.live();
  if (!live) throw "Could not check whether this session is open elsewhere. Nothing was sent.";
  if (live.openElsewhere.has(id)) {
    throw "This session is now open in a terminal or another app. Nothing was sent. Answer it there.";
  }
  if (live.states.get(id) === "working") {
    throw "Claude Code went back to work on this session. Nothing was sent.";
  }
  if (live.background.has(id)) {
    // Claude Code only continues a session whose process has ended. Otherwise it makes a copy.
    await cli.stop(id);
    await new Promise((resolve) => setTimeout(resolve, exitMs));
  }
  const started = startedSession(await cli.resume(reply, prompt));
  if (started && !id.startsWith(started)) {
    throw "This session was opened elsewhere at the same moment, so the answer went to a copy of it. Look for the copy on the board before sending again.";
  }
}
