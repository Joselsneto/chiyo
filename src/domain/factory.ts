import type { Chosen } from "./types";

/** An agent of one project, and where its machine stands. */
export interface Agent {
  id: string;
  name: string;
  /** What it does in every task. */
  instructions: string;
  chosen: Chosen;
  /** The person looks at its result before it moves on. */
  needsApproval: boolean;
  /** In cells of the floor, not in pixels. */
  x: number;
  y: number;
}

/** Takes the result of one agent to another. */
export interface Belt {
  from: string;
  to: string;
  /** The only outcome it carries, such as "approved". Null carries any. */
  when: string | null;
}

export interface Factory {
  agents: Agent[];
  belts: Belt[];
}

/**
 * - ready: has something delivered, but something else can still arrive
 * - starting: the command that starts its session was called and has not answered
 * - working: its session exists. What it is doing now is the session's own state
 * - approval: it ended, and the person looks at it before it moves on
 * - choice: it ended without saying which of its belts to use
 * - failed: it has no result, and `error` says why
 * - done: its result moved on, or there was nowhere to take it
 */
export type StepState =
  | "ready"
  | "starting"
  | "working"
  | "approval"
  | "choice"
  | "failed"
  | "done";

/** One agent working once in a run. */
export interface Step {
  id: string;
  agentId: string;
  state: StepState;
  /** The steps whose results it got. Empty when it starts the run. */
  from: string[];
  /** As in `Session`. Null until it starts. */
  sessionId: string | null;
  /** Where it worked. */
  cwd: string | null;
  branch: string | null;
  result: string | null;
  outcome: string | null;
  error: string | null;
  startedAt: number | null;
  endedAt: number | null;
}

/** One task going through the factory. */
export interface Run {
  id: string;
  task: string;
  /** As it was at the start, so that editing does not disturb the run. */
  factory: Factory;
  steps: Step[];
  startedAt: number;
  endedAt: number | null;
  /** The person ended it. */
  stopped: boolean;
}

/** Everything Chiyo keeps about a project's factory. */
export interface FactoryRecord {
  factory: Factory;
  /** Most recent first. Only the first one can still be going on. */
  runs: Run[];
  /** The last session the person started with each agent outside a run, by the agent's id. */
  chats: Record<string, string>;
}

/** What the person can do about a step that is waiting for them. */
export type Decision =
  | { kind: "pass"; outcome: string | null }
  | { kind: "retry" };
