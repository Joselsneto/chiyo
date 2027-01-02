import { problemAlone } from "./daily";
import { activeRun, type Backlog, type FactoryRecord } from "./factory";

/** The tasks that a factory goes through one after the other. Each function returns the record as it should be. */

export const backlogOf = ({ backlog }: FactoryRecord): Backlog => backlog ?? { tasks: [], on: false };

export function withTask(record: FactoryRecord, id: string, text: string): FactoryRecord {
  const task = text.trim();
  if (!task) throw "Write the task first.";
  const backlog = backlogOf(record);
  return { ...record, backlog: { ...backlog, tasks: [...backlog.tasks, { id, task }] } };
}

export function withoutTask(record: FactoryRecord, id: string): FactoryRecord {
  const backlog = backlogOf(record);
  const tasks = backlog.tasks.filter((one) => one.id !== id);
  // It may have started a moment ago, and then it has to be stopped instead.
  if (tasks.length === backlog.tasks.length) throw "This task is no longer in the backlog.";
  return { ...record, backlog: { ...backlog, tasks } };
}

export function withBacklogOn(record: FactoryRecord): FactoryRecord {
  const backlog = backlogOf(record);
  if (backlog.tasks.length === 0) throw "Add a task first.";
  const problem = problemAlone(record.factory);
  if (problem) throw problem;
  return { ...record, backlog: { ...backlog, on: true } };
}

/** The same record if it was not on. */
export function withBacklogOff(record: FactoryRecord): FactoryRecord {
  const { backlog } = record;
  return backlog?.on ? { ...record, backlog: { ...backlog, on: false } } : record;
}

/**
 * Takes out the task that starts now, or turns the backlog off if nothing can start. Null if there
 * is nothing to do. A run that waits for the person did not end, so it holds the tasks after it.
 */
export function takeNext(record: FactoryRecord): { record: FactoryRecord; task: string | null } | null {
  const { backlog } = record;
  if (!backlog?.on || activeRun(record)) return null;
  const [next, ...tasks] = backlog.tasks;
  // The factory may have changed since it was turned on.
  if (!next || problemAlone(record.factory)) return { record: withBacklogOff(record), task: null };
  return { record: { ...record, backlog: { ...backlog, tasks } }, task: next.task };
}
