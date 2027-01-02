import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { demoBackend } from "./demo";
import { parseDismissed } from "./domain/dismissed";
import { parsePullRequests } from "./domain/github";
import type { Dismissed, Project, PullRequest, Session } from "./domain/types";
import { parseLiveStates, parseSession, type LiveStates, type RawSession } from "./providers";

/** Everything the screen needs from the outside world. */
export interface Backend {
  listProjects(): Promise<Project[]>;
  /** Returns null if the person closes the folder picker. */
  pickAndAddProject(): Promise<Project[] | null>;
  removeProject(path: string): Promise<Project[]>;
  /** Read once for all projects. Empty if no provider can tell. */
  liveStates(): Promise<LiveStates>;
  sessions(path: string, now: number, live: LiveStates): Promise<Session[]>;
  /** Who runs the sessions started from Chiyo. */
  newSessionProvider: string;
  /** Resolves once the agent is running on its own. Throws the reason in plain language. */
  startSession(path: string, prompt: string): Promise<void>;
  pullRequests(path: string): Promise<PullRequest[]>;
  openUrl(url: string): Promise<void>;
  /** Not a promise, so a dismissed session never flashes on the screen when the app opens. */
  loadDismissed(): Dismissed;
  saveDismissed(dismissed: Dismissed): void;
}

const DISMISSED_KEY = "dismissed-sessions";

const nativeBackend: Backend = {
  listProjects: () => invoke("list_projects"),
  async pickAndAddProject() {
    const path = await open({ directory: true, title: "Choose the project's folder" });
    return path === null ? null : invoke("add_project", { path });
  },
  removeProject: (path) => invoke("remove_project", { path }),
  async liveStates() {
    try {
      return parseLiveStates(await invoke("read_claude_agents"));
    } catch {
      // Claude Code is missing, too old or slow. The session files still give a good guess.
      return new Map();
    }
  },
  async sessions(path, now, live) {
    const raw = await invoke<RawSession[]>("read_sessions", { path });
    return raw.flatMap((session) => parseSession(session, now, live) ?? []);
  },
  newSessionProvider: "Claude Code",
  startSession: (path, prompt) => invoke("start_claude_session", { path, prompt }),
  pullRequests: async (path) => parsePullRequests(await invoke("read_pull_requests", { path })),
  openUrl,
  loadDismissed: () => parseDismissed(localStorage.getItem(DISMISSED_KEY)),
  saveDismissed: (dismissed) => localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed)),
};

/** In the browser (`pnpm dev`) there is no access to the computer, so it uses sample data. */
export const isDemo = !isTauri();
export const backend: Backend = isDemo ? demoBackend : nativeBackend;
