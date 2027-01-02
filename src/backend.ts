import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { sendNotification } from "@tauri-apps/plugin-notification";
import { openUrl } from "@tauri-apps/plugin-opener";
import { demoBackend } from "./demo";
import { parseDismissed } from "./domain/dismissed";
import { parsePullRequests } from "./domain/github";
import type {
  Choice,
  Chosen,
  Dismissed,
  History,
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
  parseChosen,
  parseLiveSessions,
  readConversation,
  readSession,
  sendReply,
  START_CHOICES,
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
  sessions(path: string, now: number, live: LiveSessions | null): Promise<Session[]>;
  /** Slower than `sessions` and goes further back. Only for a project the person is looking at. */
  history(path: string, now: number): Promise<History>;
  /** Only for a session the person has open. */
  conversation(transcript: Transcript, range: Range): Promise<Stretch>;
  /** Who runs the sessions started from Chiyo. */
  newSessionProvider: string;
  newSessionChoices: Choice[];
  /** What was chosen for the last session, for the next one to start from. */
  loadChosen(): Chosen;
  saveChosen(chosen: Chosen): void;
  /** Resolves once the agent is running on its own. Throws the reason in plain language. */
  startSession(path: string, prompt: string, chosen: Chosen): Promise<void>;
  /** Same as `startSession`, for a session that already exists. */
  reply(reply: Reply, prompt: string): Promise<void>;
  pullRequests(path: string): Promise<PullRequest[]>;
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

const readFurther = (file: string) => invoke<string[]>("read_further", { file });

const nativeBackend: Backend = {
  listProjects: () => invoke("list_projects"),
  async pickAndAddProject() {
    const path = await open({ directory: true, title: "Choose the project's folder" });
    return path === null ? null : invoke("add_project", { path });
  },
  removeProject: (path) => invoke("remove_project", { path }),
  liveSessions,
  async sessions(path, now, live) {
    const raw = await invoke<RawSession[]>("read_sessions", { path });
    const sessions = await Promise.all(
      raw.map((session) => readSession(session, now, live, readFurther)),
    );
    return sessions.filter((session) => session !== null);
  },
  async history(path, now) {
    const [found, live] = await Promise.all([
      invoke<{ sessions: RawSession[]; hasMore: boolean }>("read_history", { path }),
      liveSessions(),
    ]);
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
  newSessionProvider: "Claude Code",
  newSessionChoices: START_CHOICES,
  loadChosen: () => parseChosen(localStorage.getItem(CHOSEN_KEY)),
  saveChosen: (chosen) => localStorage.setItem(CHOSEN_KEY, JSON.stringify(chosen)),
  startSession: async (path, prompt, chosen) =>
    invoke("start_claude_session", { path, prompt, ...checkChosen(chosen) }),
  reply: (reply, prompt) =>
    sendReply(reply, prompt, {
      live: liveSessions,
      stop: (id) => invoke("stop_claude_session", { id }),
      resume: ({ id, cwd }, text) =>
        invoke("resume_claude_session", { path: cwd, id, prompt: text }),
    }),
  pullRequests: async (path) => parsePullRequests(await invoke("read_pull_requests", { path })),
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
