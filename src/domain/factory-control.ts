import type { Decision, Factory, FactoryRecord } from "./factory";

/** What the screen can do with one project's factory. Each one throws the reason in plain language. */
export interface FactoryControl {
  record: FactoryRecord;
  /** Saves it. A run that is going on keeps the one it started with. */
  save(factory: Factory): Promise<void>;
  /** `startAt` is only needed when no agent is free of incoming belts. */
  run(task: string, startAt?: string): Promise<void>;
  /** Ends the run and the agents working in it. */
  stop(): Promise<void>;
  decide(stepId: string, decision: Decision): Promise<void>;
  /** Talks to one agent alone, outside any run. The new session's id goes to `record.chats`. */
  talk(agentId: string, prompt: string): Promise<void>;
}
