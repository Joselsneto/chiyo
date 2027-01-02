/** A project added by the user: a folder on the computer. */
export interface Project {
  name: string;
  path: string;
}

/**
 * What an agent is doing, regardless of who runs it.
 * - question: stopped until the person answers something
 * - permission: stopped until the person allows or denies an action
 * - finished: ended its turn
 * - working: was active recently
 * - stalled: should be working, but has been quiet for too long
 */
export type SessionState = "question" | "permission" | "finished" | "working" | "stalled";

export interface Session {
  id: string;
  /** Display name of whoever runs the agent. */
  provider: string;
  state: SessionState;
  title: string;
  branch: string | null;
  /** The folder it works in. */
  cwd: string;
  lastActivity: number;
  /** The usage limit that stopped it, if its provider says when that ends. */
  limit?: { text: string; endsAt: number };
  /** Command to resume the session in the terminal. */
  resumeCommand: string;
  /** Where to send a prompt, or why it cannot take one now. */
  reply: Reply | NoReply;
  /** Its turn ended, and its process is still there, in no window that Chiyo knows of. */
  isIdle?: boolean;
  transcript: Transcript;
}

/** Something the person can choose when starting a session, as its provider offers it. */
export interface Choice {
  id: string;
  label: string;
  options: { value: string; label: string }[];
}

/** The chosen value of each `Choice`, by its id. Without one, the person's own settings apply. */
export type Chosen = Record<string, string>;

/** What the provider needs to continue a session. */
export interface Reply {
  id: string;
  cwd: string;
}

/**
 * - working: in the middle of its turn
 * - open-elsewhere: only the window that has it open can answer it
 * - terminal-only: what it asks for is not known, and it would forget it
 * - unknown: cannot tell whether it is open elsewhere
 * - folder-gone: the folder it worked in was deleted
 * - unsupported: its provider only continues sessions in the terminal
 */
export type NoReply =
  | "working"
  | "open-elsewhere"
  | "terminal-only"
  | "unknown"
  | "folder-gone"
  | "unsupported";

/** Where a session's conversation is. Only its provider can read it. */
export interface Transcript {
  format: "claude-code" | "codex";
  file: string;
}

export interface Message {
  id: string;
  /** An action is something the agent did, in short form. */
  from: "person" | "agent" | "action";
  text: string;
  /** The agent ended its turn with it, and not because of an error. */
  endsTurn?: true;
}

/** Part of a conversation, and where it is in the whole. It starts at 0. */
export interface Stretch {
  messages: Message[];
  start: number;
  end: number;
}

/** Which part of a conversation to read: its end, or what is next to a part already read. */
export type Range = { after?: number; before?: number };

/** Sessions the person has already seen: the session's id and its last activity at that moment. */
export type Dismissed = Record<string, number>;

/** Sessions of a project, going further back than what the board needs. */
export interface History {
  sessions: Session[];
  /** There are others, too many to read. */
  hasMore: boolean;
}

export type Checks = "green" | "red" | "running" | "none";

/**
 * Whether another agent checked the PR, beyond its CI.
 * - expired: it was checked, but not at the commit it has now
 */
export type Verification = "verified" | "expired" | "none";

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  hasConflict: boolean;
  checks: Checks;
  verification: Verification;
  /** The latest one when it was read, so that only what the person saw can be merged. */
  commit: string;
  /** The commit that its changes are compared with. */
  base: string;
  /** All that it changes, to notice when GitHub does not send everything. */
  changedFiles: number;
  additions: number;
  deletions: number;
  updatedAt: number;
}

/** What a PR does to one file. */
export interface FileChange {
  path: string;
  /** What happened to the whole file, in plain language. Null if it was only edited. */
  note: string | null;
  /** Null if GitHub did not say how many lines changed. */
  counts: { additions: number; deletions: number } | null;
  /** The changed lines, as `parsePatch` reads them. Null if GitHub did not send them. */
  patch: string | null;
}

/** How much the person's plan lets them use in a period, in all projects together. */
export interface Limit {
  /** What it covers, such as "Week". */
  name: string;
  percentLeft: number;
  /** When all of it is available again. Null if the provider does not say. */
  renewsAt: number | null;
}

export type Status = "waiting" | "problem" | "working" | "idle";

/** One row on the board: something happening in a project. */
export interface Item {
  id: string;
  status: Exclude<Status, "idle">;
  title: string;
  reason: string;
  since: number;
  /** Another agent already checked it, so it is the quickest for the person to finish. */
  verified?: boolean;
  action:
    | { kind: "open"; pr: PullRequest }
    | { kind: "resume"; session: Session }
    /** A step of the project's run. */
    | { kind: "factory"; stepId: string };
}

export interface ProjectBoard {
  project: Project;
  status: Status;
  items: Item[];
  /** The ones read for the board, including those with nothing to show in `items`. */
  sessions: Session[];
  lastActivity: number | null;
  /** False until GitHub answers for the first time. */
  knowsPullRequests: boolean;
  /** Why the PRs could not be read, in plain language. */
  githubNotice: string | null;
}
