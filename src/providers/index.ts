import { join } from "../domain/conversation";
import type { Range, Session, Stretch, Transcript } from "../domain/types";
import * as claudeCode from "./claude-code";
import * as codex from "./codex";
import type { LiveSessions, Picked, RawSession } from "./shared";

export {
  checkChosen,
  parseChosen,
  parseLimits,
  parseLiveSessions,
  sendReply,
  START_CHOICES,
} from "./claude-code";
export type { LiveSessions, RawSession };

const PARSERS = { "claude-code": claudeCode.parseSession, codex: codex.parseSession };
const REPLIES = { "claude-code": claudeCode.findReply, codex: () => "unsupported" as const };
const IDLE = { "claude-code": claudeCode.isIdle, codex: () => false };
const MESSAGES = { "claude-code": claudeCode.parseMessages, codex: codex.parseMessages };

/** The id, as in `Session`, of a session that was just started, or its beginning. */
export function startedId(output: string): string {
  const id = claudeCode.startedSession(output);
  if (!id) {
    throw "Claude Code did not say which session it started. Check the board before sending again.";
  }
  return `claude-code-${id}`;
}

/** What Claude Code itself calls a session. */
export const claudeId = (id: string) => id.replace(/^claude-code-/, "");

export const stopSession = (id: string, cli: Pick<claudeCode.ClaudeCli, "live" | "stop">) =>
  claudeCode.stopSession(claudeId(id), cli);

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
        cwd: raw.cwd,
        reply: REPLIES[raw.provider](raw, session.state, live),
        isIdle: IDLE[raw.provider](raw.id, session.state, live),
        transcript: { format: raw.provider, file: raw.file },
      }
    );
  } catch {
    return null;
  }
}

/**
 * What a session and its subagents spent, or null if that is not known. It goes through the whole
 * files, so it is only for a session that just ended its part in a run.
 */
export async function readTokens(
  { format, file }: Transcript,
  readFields: (file: string, picked: Picked) => Promise<unknown[][]>,
): Promise<number | null> {
  if (format !== "claude-code") return null;
  return claudeCode.countTokens(await readFields(file, claudeCode.TOKENS));
}

/** Complete lines of a file, and where they are in it. */
export interface Page {
  lines: string[];
  start: number;
  end: number;
}

/** 8 MB. In 206 real sessions the last request was further back than that only once. */
const MAX_PAGES = 16;

/**
 * Reads back until there is a request from the person, so that what comes after it makes sense.
 * With `after`, reads all that is new, however much it is: a gap would take away what is being read.
 */
export async function readConversation(
  { format, file }: Transcript,
  range: Range,
  readPage: (file: string, range: Range) => Promise<Page>,
): Promise<Stretch> {
  const read = async (part: Range): Promise<Stretch> => {
    const { lines, start, end } = await readPage(file, part);
    const said = lines.flatMap(MESSAGES[format]);
    return { messages: said.map((one, index) => ({ ...one, id: `${start}-${index}` })), start, end };
  };
  let found = await read(range);
  const { after } = range;
  if (after !== undefined) {
    while (found.start > after) found = join(found, await read({ after, before: found.start }));
    return found;
  }
  for (let pages = 1; pages < MAX_PAGES && found.start > 0; pages++) {
    if (found.messages.some(({ from }) => from === "person")) break;
    found = join(found, await read({ before: found.start }));
  }
  return found;
}
