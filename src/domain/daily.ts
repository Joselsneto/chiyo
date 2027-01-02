import {
  activeRun,
  isTime,
  pausedUntil,
  problemIn,
  startingAgents,
  type Daily,
  type Factory,
  type FactoryRecord,
  type Run,
} from "./factory";
import { canDecide } from "./factory-run";
import { timeOfDay } from "./time";
import { toTitle } from "./title";

/**
 * When a factory starts by itself. All of it goes by the local clock, which can skip an hour, repeat
 * one, change its time zone or be set back.
 */

/**
 * A start later than this is skipped. With the window hidden Chiyo looks every 30 s, and what it
 * reads first can take about as long. So more than this means that it was not running.
 */
export const LATE_MS = 2 * 60_000;
/** Of the days it started on, enough for a clock that was wrong by some days and was set back. */
const DAYS_KEPT = 10;
const DAY_MS = 24 * 60 * 60_000;

/** In plain language. Null if it can start without anybody there to choose. */
export function problemAlone(factory: Factory): string | null {
  const problem = problemIn(factory);
  if (problem || startingAgents(factory).length > 0) return problem;
  return "Every agent is in a loop, so none of them is the first. Start it yourself, or add one before the loop.";
}

/** The record with what the person set. Throws the reason if it could never start. */
export function withDaily(
  record: FactoryRecord,
  { task, time, on }: Pick<Daily, "task" | "time" | "on">,
  now: number,
): FactoryRecord {
  if (!isTime(time)) throw "Write a time such as 07:45.";
  if (on && !task.trim()) throw "Write the task first.";
  const problem = on ? problemAlone(record.factory) : null;
  if (problem) throw problem;
  const { daily: old } = record;
  // With the same time, one that is due at this very moment still counts.
  const since = on && old?.on && old.time === time ? old.since : now;
  const startedOn = old?.startedOn ?? [];
  return { ...record, daily: { task: task.trim(), time, on, since, startedOn, missed: null } };
}

/** What changes now that `now` came, and whether the task starts. Null if there is nothing to do. */
export function whatIsDue(
  record: FactoryRecord,
  now: number,
): { daily: Daily; starts: boolean } | null {
  const { daily } = record;
  if (!daily?.on) return null;
  // The clock was set back. Otherwise nothing would be due until it gets there again.
  if (daily.since > now) return { daily: { ...daily, since: now }, starts: false };
  const today = timeOn(0, daily.time, now);
  const at = today <= now ? today : timeOn(-1, daily.time, now);
  if (at <= daily.since || daily.startedOn.includes(dayOf(at))) return null;
  const why = whyNot(record, at, now);
  if (why) return { daily: { ...daily, since: now, missed: { at, why } }, starts: false };
  const startedOn = [dayOf(at), ...daily.startedOn].slice(0, DAYS_KEPT);
  return { daily: { ...daily, since: now, startedOn, missed: null }, starts: true };
}

function whyNot(record: FactoryRecord, at: number, now: number): string | null {
  const isLate = now - at > LATE_MS;
  const run = activeRun(record);
  if (!run || (isLate && run.startedAt > at)) {
    return isLate ? "Chiyo was probably closed, or the computer asleep." : problemAlone(record.factory);
  }
  if (pausedUntil(run) !== null) return "The last task was paused by a usage limit.";
  if (run.steps.some(canDecide)) return "The last task was waiting for you.";
  return "The last task was still going on.";
}

export function nextStart({ time, startedOn }: Daily, now: number): number {
  let day = 0;
  let at = timeOn(day, time, now);
  while (at <= now || startedOn.includes(dayOf(at))) at = timeOn(++day, time, now);
  return at;
}

/** What it last did, for as long as it is news. Null if nothing. */
export function dailyNews({ daily, runs }: FactoryRecord, now: number): string | null {
  const run = runs.find(({ byItself }) => byItself);
  const isNews = (at: number) => now - at < DAY_MS;
  if (daily?.missed && isNews(daily.missed.at)) {
    const { at, why } = daily.missed;
    return `Did not start by itself (${timeOfDay(at, now)}). ${why}`;
  }
  return run && isNews(run.startedAt) ? `${startedByItself(run, now)}: ${toTitle(run.task)}` : null;
}

export const startedByItself = ({ startedAt }: Run, now: number) =>
  `Started by itself (${timeOfDay(startedAt, now)})`;

/** A time that the clocks skip is as much later as they skip. Of one that happens twice, the first. */
function timeOn(daysFromNow: number, time: string, now: number): number {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  const today = new Date(now);
  const day = today.getDate() + daysFromNow;
  return new Date(today.getFullYear(), today.getMonth(), day, hours, minutes).getTime();
}

const dayOf = (at: number) => new Date(at).toDateString();
