import type { Daily, Decision, Factory, FactoryRecord } from "./factory";

/** What the screen can do with one project's factory. Each one throws the reason in plain language. */
export interface FactoryControl {
  record: FactoryRecord;
  /**
   * What went wrong without the person having asked for anything, or why the record could not be
   * read. In that case it is empty, nothing can be changed and the file stays as it is.
   */
  error: string | null;
  /** Saves it. A run that is going on keeps the one it started with. */
  save(factory: Factory): Promise<void>;
  /** `startAt` is only needed when no agent is free of incoming belts. */
  run(task: string, startAt?: string): Promise<void>;
  /** Ends the run and the agents working in it. The backlog is turned off. */
  stop(): Promise<void>;
  decide(stepId: string, decision: Decision): Promise<void>;
  /** Talks to one agent alone, outside any run. The new session's id goes to `record.chats`. */
  talk(agentId: string, prompt: string): Promise<void>;
  /** The task that starts by itself every day, or not. */
  setDaily(daily: Pick<Daily, "task" | "time" | "on">): Promise<void>;
  addToBacklog(task: string): Promise<void>;
  removeFromBacklog(taskId: string): Promise<void>;
  /** On, it goes through its tasks. Off, the run that is going on still ends. */
  setBacklogOn(on: boolean): Promise<void>;
}
