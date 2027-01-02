import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { openUrl } from "@tauri-apps/plugin-opener";
import { demoBackend } from "./demo";
import { parseChanges } from "./domain/changes";
import { parseDismissed } from "./domain/dismissed";
import { parseFactory, type FactoryRecord } from "./domain/factory";
import { parsePullRequests } from "./domain/github";
import type {
  Choice,
  Chosen,
  Dismissed,
  FileChange,
  History,
  Limit,
  Project,
  PullRequest,
  Range,
  Reply,
  Session,
  Stretch,
  Transcript,
} from "./domain/types";
import {
  checkChosen,
  claudeId,
  parseChosen,
  parseLimits,
  parseLiveSessions,
  readConversation,
  readSession,
  readTokens,
  sendReply,
  START_CHOICES,
  startedId,
  stopSession,
  type LiveSessions,
  type RawSession,
} from "./providers";

/** Everything the screen needs from the outside world. */
export interface Backend {
  listProjects(): Promise<Project[]>;
  /** Returns null if the person closes the folder picker. */
  pickAndAddProject(): Promise<Project[] | null>;
  removeProject(path: string): Promise<Project[]>;
  /** Read once for all projects. Null if no provider can tell. */
  liveSessions(): Promise<LiveSessions | null>;
  /** What is left of the plan that runs the sessions. Empty if there is no limit or no way to know. */
  limits(): Promise<Limit[]>;
  /** The most recent ones, and those in `keep` however old. An id there can be just its beginning. */
  sessions(
    path: string,
    now: number,
    live: LiveSessions | null,
    keep: string[],
  ): Promise<Session[]>;
  /** Slower than `sessions` and goes further back. Only for a project the person is looking at. */
  history(path: string, now: number, live: LiveSessions | null): Promise<History>;
  /** Only for a session the person has open. */
  conversation(transcript: Transcript, range: Range): Promise<Stretch>;
  /** What a session spent so far. Null if its provider does not say. */
  tokens(transcript: Transcript): Promise<number | null>;
  /** Who runs the sessions started from Chiyo. */
  newSessionProvider: string;
  newSessionChoices: Choice[];
  /** What was chosen for the last session, for the next one to start from. */
  loadChosen(): Chosen;
  saveChosen(chosen: Chosen): void;
  /**
   * Resolves once the agent is running on its own, with the beginning of its session's id.
   * Throws the reason in plain language.
   */
  startSession(path: string, prompt: string, chosen: Chosen): Promise<string>;
  /** Ends the agent. Its conversation stays. Throws if it may still be running. */
  stopSession(id: string): Promise<void>;
  /** Same as `startSession`, for a session that already exists. */
  reply(reply: Reply, prompt: string): Promise<void>;
  /** What Chiyo keeps about a project's factory. Throws if it cannot be understood. */
  loadFactory(path: string): Promise<FactoryRecord>;
  /** False, without saving it, if it does not come right after the version that is stored. */
  saveFactory(path: string, record: FactoryRecord): Promise<boolean>;
  pullRequests(path: string): Promise<PullRequest[]>;
  /**
   * The files that the PR changes, at the commit that was read and not at a newer one. Some can be
   * missing: see `whatIsMissing`. Slow and large, so only for a PR the person has open.
   */
  changes(path: string, pr: PullRequest): Promise<FileChange[]>;
  /**
   * Only for a click of the person. Throws if GitHub refuses it, as it does when the PR is no longer
   * at the commit that was read.
   */
  mergePullRequest(path: string, pr: PullRequest): Promise<void>;
  openUrl(url: string): Promise<void>;
  /** Shows it outside the window, where the system has a place for it. */
  showWaitingCount(count: number): Promise<void>;
  /** Not a promise, so a dismissed session never flashes on the screen when the app opens. */
  loadDismissed(): Dismissed;
  saveDismissed(dismissed: Dismissed): void;
  notify(notification: { title: string; body: string }): Promise<void>;
  /** Whether the person wants notifications. They do until they say otherwise. */
  loadNotifies(): boolean;
  saveNotifies(notifies: boolean): void;
}

const DISMISSED_KEY = "dismissed-sessions";
const CHOSEN_KEY = "new-session-choices";
const NOTIFICATIONS_KEY = "notifications";

async function liveSessions(): Promise<LiveSessions | null> {
  try {
    return parseLiveSessions(await invoke("read_claude_agents"));
  } catch {
    // Claude Code is missing, too old or slow. The session files still give a good guess.
    return null;
  }
}

const stop = (id: string) => invoke<void>("stop_claude_session", { id });

const readFurther = (file: string) => invoke<string[]>("read_further", { file });

const nativeBackend: Backend = {
  listProjects: () => invoke("list_projects"),
  async pickAndAddProject() {
    const path = await open({ directory: true, title: "Choose the project's folder" });
    return path === null ? null : invoke("add_project", { path });
  },
  removeProject: (path) => invoke("remove_project", { path }),
  liveSessions,
  limits: () => invoke<string>("read_claude_limits").then(parseLimits).catch(() => []),
  async sessions(path, now, live, keep) {
    const raw = await invoke<RawSession[]>("read_sessions", { path, keep: keep.map(claudeId) });
    const sessions = await Promise.all(
      raw.map((session) => readSession(session, now, live, readFurther)),
    );
    return sessions.filter((session) => session !== null);
  },
  async history(path, now, live) {
    const found = await invoke<{ sessions: RawSession[]; hasMore: boolean }>("read_history", {
      path,
    });
    const sessions: Session[] = [];
    // One at a time, because a large answer freezes the screen while it arrives.
    for (const raw of found.sessions) {
      const tail = await invoke<string[]>("read_tail", { file: raw.file }).catch(() => []);
      const lines = [...raw.lines, ...tail];
      const session = await readSession({ ...raw, lines }, now, live, readFurther);
      if (session) sessions.push(session);
    }
    return { sessions, hasMore: found.hasMore };
  },
  conversation: (transcript, range) =>
    readConversation(transcript, range, (file, { after, before }) =>
      invoke("read_page", { file, after, before }),
    ),
  tokens: (transcript) =>
    readTokens(transcript, (file, picked) => invoke("read_fields", { file, ...picked })),
  newSessionProvider: "Claude Code",
  newSessionChoices: START_CHOICES,
  loadChosen: () => parseChosen(localStorage.getItem(CHOSEN_KEY)),
  saveChosen: (chosen) => localStorage.setItem(CHOSEN_KEY, JSON.stringify(chosen)),
  startSession: async (path, prompt, chosen) =>
    startedId(await invoke("start_claude_session", { path, prompt, ...checkChosen(chosen) })),
  stopSession: (id) => stopSession(id, { live: liveSessions, stop }),
  reply: (reply, prompt) =>
    sendReply(reply, prompt, {
      live: liveSessions,
      stop,
      resume: ({ id, cwd }, text) =>
        invoke("resume_claude_session", { path: cwd, id, prompt: text }),
    }),
  loadFactory: async (path) => parseFactory(await invoke("load_factory", { path })),
  saveFactory: (path, record) => invoke("save_factory", { path, record }),
  pullRequests: async (path) => parsePullRequests(await invoke("read_pull_requests", { path })),
  changes: async (path, pr) =>
    parseChanges(await invoke("read_changes", { path, base: pr.base, commit: pr.commit }), pr),
  mergePullRequest: (path, { number, commit }) =>
    invoke("merge_pull_request", { path, number, commit }),
  openUrl,
  showWaitingCount: (count) => invoke("show_waiting_count", { count }),
  loadDismissed: () => parseDismissed(localStorage.getItem(DISMISSED_KEY)),
  saveDismissed: (dismissed) => localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed)),
  notify: async (notification) => sendNotification(notification),
  loadNotifies: () => localStorage.getItem(NOTIFICATIONS_KEY) !== "off",
  saveNotifies: (notifies) => localStorage.setItem(NOTIFICATIONS_KEY, notifies ? "on" : "off"),
};

/** In the browser (`pnpm dev`) there is no access to the computer, so it uses sample data. */
export const isDemo = !isTauri();
export const backend: Backend = isDemo ? demoBackend : nativeBackend;
