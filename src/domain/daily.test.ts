import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dailyNews, LATE_MS, nextStart, problemAlone, whatIsDue, withDaily } from "./daily";
import { EMPTY_RECORD, parseFactory, type Daily, type FactoryRecord, type Run } from "./factory";
import { drawn } from "./factory-drawing";
import { newRun } from "./factory-run";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** These are about the clock, so each one says where it is, whatever the computer's own zone. */
const goTo = (zone: string) => vi.stubEnv("TZ", zone);
/** By the local clock of wherever the test is. */
const local = (text: string) => new Date(text).getTime();

const SET = { task: "Look for upkeep", time: "08:30", on: true };
const EMPTY: FactoryRecord = { ...EMPTY_RECORD, factory: drawn("A>B") };
const setAt = (when: string, over: Partial<typeof SET> = {}, record = EMPTY) =>
  withDaily(record, { ...SET, ...over }, local(when));

/** Looks at the clock once, and keeps what came out of it. */
function look(record: FactoryRecord, now: number) {
  const due = whatIsDue(record, now);
  return { record: due ? { ...record, daily: due.daily } : record, starts: due?.starts ?? false };
}

/** Looks every 30 s for some time. Returns when it started. */
function watch(record: FactoryRecord, from: number, to: number) {
  const startedAt: number[] = [];
  for (let now = from; now <= to; now += 30_000) {
    const seen = look(record, now);
    record = seen.record;
    if (seen.starts) startedAt.push(now);
  }
  return { record, startedAt };
}

const runFrom = (at: number, over: Partial<Run> = {}): Run => ({
  ...newRun({ id: "r", path: "/game" }, "Earlier", drawn("A>B"), undefined, at),
  ...over,
});

beforeEach(() => void goTo("Europe/Lisbon"));
afterEach(() => void vi.unstubAllEnvs());

it("starts at its time, once a day, and only if it is on", () => {
  const { startedAt } = watch(setAt("2027-01-02T07:00"), local("2027-01-02T07:00"), local("2027-01-04T20:00"));
  expect(startedAt).toEqual(["02", "03", "04"].map((day) => local(`2027-01-${day}T08:30`)));
  const off = setAt("2027-01-02T07:00", { on: false });
  expect(whatIsDue(off, local("2027-01-02T08:30"))).toBeNull();
  expect(whatIsDue(EMPTY, local("2027-01-02T08:30"))).toBeNull();
});

it("a time that already passed today is for tomorrow", () => {
  for (const when of ["2027-01-02T08:30:20", "2027-01-02T10:00"]) {
    const record = setAt(when);
    expect(whatIsDue(record, local(when) + 1000)).toBeNull();
    expect(nextStart(record.daily!, local(when))).toBe(local("2027-01-03T08:30"));
  }
  const early = local("2027-01-02T08:29:59");
  expect(nextStart(setAt("2027-01-02T07:00").daily!, early)).toBe(local("2027-01-02T08:30"));
});

it("does not start twice in a day by editing the time, or turning it off and on", () => {
  const started = look(setAt("2027-01-02T07:00"), local("2027-01-02T08:30:03"));
  expect(started.starts).toBe(true);
  const edited = setAt("2027-01-02T09:00", { time: "10:00" }, started.record);
  expect(nextStart(edited.daily!, local("2027-01-02T09:00"))).toBe(local("2027-01-03T10:00"));
  const off = setAt("2027-01-02T09:01", { on: false }, edited);
  const on = setAt("2027-01-02T09:02", { time: "11:00" }, off);
  const { startedAt } = watch(on, local("2027-01-02T09:02"), local("2027-01-03T12:00"));
  expect(startedAt).toEqual([local("2027-01-03T11:00")]);
});

it("editing the task at the very moment it is due does not skip the day", () => {
  const edited = setAt("2027-01-02T08:30:02", { task: "Another" }, setAt("2027-01-02T07:00"));
  expect(whatIsDue(edited, local("2027-01-02T08:30:04"))?.starts).toBe(true);
});

it("starts a little late, but never later than that, and says it once", () => {
  const record = setAt("2027-01-02T07:00");
  const at = local("2027-01-02T08:30");
  expect(whatIsDue(record, at - 1)).toBeNull();
  expect(whatIsDue(record, at + LATE_MS)?.starts).toBe(true);
  const late = look(record, at + LATE_MS + 1);
  expect(late.starts).toBe(false);
  expect(late.record.daily!.missed).toEqual({ at, why: expect.stringContaining("probably closed") });
  expect(whatIsDue(late.record, at + HOUR)).toBeNull();
});

it("one that was missed can still be given a later time on the same day", () => {
  const { record } = look(setAt("2027-01-02T07:00"), local("2027-01-02T12:00"));
  const edited = setAt("2027-01-02T12:01", { time: "13:00" }, record);
  expect(edited.daily!.missed).toBeNull();
  expect(whatIsDue(edited, local("2027-01-02T13:00"))?.starts).toBe(true);
});

it("after days closed, says only the last one it missed", () => {
  const { record } = look(setAt("2027-01-02T07:00"), local("2027-01-09T07:00"));
  expect(record.daily!.missed!.at).toBe(local("2027-01-08T08:30"));
  expect(whatIsDue(record, local("2027-01-09T07:01"))).toBeNull();
  expect(whatIsDue(record, local("2027-01-09T08:30"))?.starts).toBe(true);
});

it("a start just before midnight counts for its own day", () => {
  const record = setAt("2027-01-02T07:00", { time: "23:59" });
  const { startedAt } = watch(record, local("2027-01-03T00:00:20"), local("2027-01-04T01:00"));
  expect(startedAt).toEqual([local("2027-01-03T00:00:20"), local("2027-01-03T23:59:20")]);
});

it.each<[string, (at: number) => Run, string]>([
  ["is still going on", (at) => runFrom(at - HOUR), "still going on"],
  [
    "waits for the person",
    (at) => {
      const run = runFrom(at - HOUR);
      return { ...run, steps: run.steps.map((step) => ({ ...step, state: "approval" })) };
    },
    "waiting for you",
  ],
  [
    "is paused by a usage limit",
    (at) => {
      const run = runFrom(at - HOUR);
      return { ...run, steps: run.steps.map((step) => ({ ...step, state: "paused", resumesAt: at + HOUR })) };
    },
    "paused by a usage limit",
  ],
])("does not start if the last run %s, and says so", (_, runAt, why) => {
  const at = local("2027-01-02T08:30");
  const record = { ...setAt("2027-01-02T07:00"), runs: [runAt(at)] };
  const seen = look(record, at);
  expect(seen.starts).toBe(false);
  expect(seen.record.daily!.missed!.why).toContain(why);
  // Ending a minute later does not make it start when nobody expects it.
  const ended = { ...seen.record, runs: [runFrom(at - HOUR, { endedAt: at + MINUTE })] };
  expect(whatIsDue(ended, at + MINUTE)).toBeNull();
  expect(whatIsDue({ ...record, runs: ended.runs }, at + MINUTE)?.starts).toBe(true);
  // The reason is the run even when nobody was looking at the time.
  expect(look(record, at + HOUR).record.daily!.missed!.why).toContain(why);
});

it("a run that the person started later is not why it did not start", () => {
  const at = local("2027-01-02T08:30");
  const record = { ...setAt("2027-01-02T07:00"), runs: [runFrom(at + HOUR)] };
  expect(look(record, at + 2 * HOUR).record.daily!.missed!.why).toContain("probably closed");
});

it("a factory that cannot run alone cannot be turned on, and says why if it was changed later", () => {
  const at = local("2027-01-02T08:30");
  for (const factory of [drawn("A>B B>A"), drawn("A>A"), { agents: [], belts: [] }]) {
    const problem = problemAlone(factory);
    expect(problem).not.toBeNull();
    expect(() => setAt("2027-01-02T07:00", {}, { ...EMPTY, factory })).toThrow(problem!);
    const seen = look({ ...setAt("2027-01-02T07:00"), factory }, at);
    expect(seen).toMatchObject({ starts: false, record: { daily: { missed: { at, why: problem } } } });
    // It can always be turned off.
    setAt("2027-01-02T07:00", { on: false }, { ...EMPTY, factory });
  }
  expect(problemAlone(drawn("A>B B>A"))).toContain("loop");
  expect(problemAlone(drawn("A>B B>C C-changes>B C-approved>dock"))).toBeNull();
  expect(() => setAt("2027-01-02T07:00", { task: " " })).toThrow("task");
  expect(() => setAt("2027-01-02T07:00", { time: "" })).toThrow("time");
});

it("the clock that skips an hour, or repeats one, still gives one start a day", () => {
  goTo("America/New_York");
  const spring = setAt("2027-03-13T12:00", { time: "02:30" });
  // 02:30 does not exist on the 14th.
  expect(watch(spring, local("2027-03-14T00:00"), local("2027-03-15T12:00")).startedAt).toEqual([
    local("2027-03-14T03:30"),
    local("2027-03-15T02:30"),
  ]);
  const autumn = setAt("2027-11-06T12:00", { time: "01:30" });
  // 01:30 happens twice on the 7th.
  const first = Date.parse("2027-11-07T05:30:00Z");
  expect(watch(autumn, first - 2 * HOUR, first + 23 * HOUR).startedAt).toEqual([first]);
  const closedAtFirst = look(autumn, first + HOUR);
  expect(closedAtFirst.starts).toBe(false);
  expect(closedAtFirst.record.daily!.missed!.at).toBe(first);
});

it("goes by the clock of wherever the computer is", () => {
  goTo("Asia/Tokyo");
  const tokyo = watch(setAt("2027-01-02T07:00"), local("2027-01-02T07:00"), local("2027-01-02T12:00"));
  expect(tokyo.startedAt).toHaveLength(1);
  // There it is still the evening of the 1st. The 2nd already had its start.
  goTo("America/Los_Angeles");
  const west = watch(tokyo.record, local("2027-01-01T20:00"), local("2027-01-03T12:00"));
  expect(west.startedAt).toEqual([local("2027-01-03T08:30")]);
  expect(nextStart(tokyo.record.daily!, local("2027-01-01T20:00"))).toBe(local("2027-01-03T08:30"));
  goTo("Asia/Tokyo");
  const east = watch(west.record, local("2027-01-04T07:00"), local("2027-01-04T12:00"));
  expect(east.startedAt).toEqual([local("2027-01-04T08:30")]);
});

it("the clock set back does not start it again, and does not leave it waiting for a wrong day", () => {
  const started = look(setAt("2027-01-02T07:00"), local("2027-01-02T08:30"));
  const again = watch(started.record, local("2027-01-02T07:00"), local("2027-01-02T12:00"));
  expect(again.startedAt).toEqual([]);
  // It was a year ahead, and started then too.
  const ahead = watch(again.record, local("2028-01-02T08:00"), local("2028-01-02T09:00"));
  expect(ahead.startedAt).toHaveLength(1);
  const fixed = watch(ahead.record, local("2027-01-02T12:01"), local("2027-01-03T12:00"));
  expect(fixed.startedAt).toEqual([local("2027-01-03T08:30")]);
  // A day ahead, and back to a day that already had its start.
  const back = watch(fixed.record, local("2027-01-02T07:00"), local("2027-01-02T12:00"));
  expect(back.startedAt).toEqual([]);
});

it("tells what it did by itself, or did not, for a day", () => {
  const at = local("2027-01-02T08:30");
  const run = runFrom(at, { byItself: true, task: "Look for upkeep" });
  const record = { ...setAt("2027-01-02T07:00"), runs: [runFrom(at + HOUR, { endedAt: at + HOUR }), run] };
  expect(dailyNews(record, at + 2 * HOUR)).toBe("Started by itself (08:30): Look for upkeep");
  expect(dailyNews(record, at + 25 * HOUR)).toBeNull();
  expect(dailyNews({ ...record, runs: [runFrom(at)] }, at)).toBeNull();
  const { record: missed } = look(record, local("2027-01-03T08:40"));
  expect(dailyNews(missed, local("2027-01-04T07:00"))).toBe(
    "Did not start by itself (3 Jan, 08:30). Chiyo was probably closed, or the computer asleep.",
  );
});

it("reads records saved before this existed, and refuses a time it cannot tell", () => {
  const { daily, ...old } = setAt("2027-01-02T07:00");
  expect(parseFactory(old)).toEqual(old);
  expect(parseFactory({ ...old, daily })).toEqual({ ...old, daily });
  for (const wrong of [{ task: 1 }, { time: "8h" }, { time: "24:00" }, { since: null }, { startedOn: null }] as object[]) {
    expect(() => parseFactory({ ...old, daily: { ...daily, ...wrong } as Daily })).toThrow();
  }
});
