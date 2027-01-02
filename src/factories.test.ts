import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { backend } from "./backend";
import { activeRun, EMPTY_RECORD, type Agent, type FactoryRecord } from "./domain/factory";
import { drawn } from "./domain/factory-drawing";
import { GO_ON } from "./domain/factory-prompt";
import { keepFactories, sessionsOf } from "./factories";
import type { Message, Session, SessionState } from "./domain/types";

const PATH = "/projects/game";
const start = vi.spyOn(backend, "startSession");
const stop = vi.spyOn(backend, "stopSession");
const save = vi.spyOn(backend, "saveFactory");
const load = vi.spyOn(backend, "loadFactory");
const conversation = vi.spyOn(backend, "conversation");
const sessions = vi.spyOn(backend, "sessions");
const reply = vi.spyOn(backend, "reply");
const tokens = vi.spyOn(backend, "tokens");

/** What is on the disk, by project. */
let disk: Record<string, FactoryRecord>;
/** What happened, in order. */
let log: string[];

const flush = () => new Promise((resolve) => setTimeout(resolve));
const withFactory = (drawing: string, over?: Record<string, Partial<Agent>>): FactoryRecord => ({
  ...EMPTY_RECORD,
  factory: drawn(drawing, over),
});
const statesIn = (record: FactoryRecord) =>
  record.runs[0]?.steps.map(({ agentId, state }) => `${agentId} ${state}`);

const session = (id: string, state: SessionState = "finished", ago = 60_000): Session => ({
  id: `${id}-whole`,
  provider: "Claude Code",
  state,
  title: id,
  branch: null,
  cwd: PATH,
  lastActivity: Date.now() - ago,
  resumeCommand: "",
  reply: "unknown",
  transcript: { format: "claude-code", file: id },
});

async function open(path = PATH) {
  const factories = keepFactories();
  await factories.load(path);
  return {
    ...factories,
    control: () => factories.control(path),
    see: (...sessions: Session[]) => factories.move(path, sessions, Date.now()),
  };
}

/** What a call to the computer answers, when the test says so. */
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  disk = { [PATH]: withFactory("A>B") };
  log = [];
  let started = 0;
  load.mockReset().mockImplementation(async (path) => disk[path] ?? EMPTY_RECORD);
  save.mockReset().mockImplementation(async (path, record) => {
    if (record.version !== (disk[path]?.version ?? 0) + 1) return false;
    disk[path] = record;
    log.push(`saved ${statesIn(record)}`);
    return true;
  });
  start.mockReset().mockImplementation(async (_, prompt) => {
    log.push(`start ${prompt[0]}`);
    return `s${++started}`;
  });
  stop.mockReset().mockResolvedValue();
  sessions.mockReset().mockResolvedValue([]);
  reply.mockReset().mockResolvedValue();
  tokens.mockReset().mockResolvedValue(null);
  conversation.mockReset().mockResolvedValue({
    messages: [{ id: "1", from: "agent", text: "Done", endsTurn: true }],
    start: 0,
    end: 1,
  });
});

it("saves that an agent is starting before it starts, and what it answered after", async () => {
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  await factory.see(session("s1"));
  await flush();
  await factory.see(session("s1"), session("s2"));
  expect(log).toEqual([
    "saved A starting",
    "start A",
    "saved A working",
    "saved A done,B starting",
    "start B",
    "saved A done,B working",
    "saved A done,B done",
  ]);
  expect(activeRun(factory.control().record)).toBeNull();
});

it("starts nothing when it could not save", async () => {
  const factory = await open();
  save.mockRejectedValueOnce("The disk is full");
  await expect(factory.control().run("Task")).rejects.toBe("The disk is full");
  await flush();
  expect(start).not.toHaveBeenCalled();
  expect(factory.control().record.runs).toEqual([]);

  await factory.control().run("Task");
  await flush();
  save.mockRejectedValueOnce("The disk is full");
  await factory.see(session("s1"));
  expect(start).toHaveBeenCalledOnce();
  expect(factory.control().error).toBe("The disk is full");
  await factory.see(session("s1"));
  expect(start).toHaveBeenCalledTimes(2);
  expect(factory.control().error).toBeNull();
});

it("starts each agent once, with clicks and refreshes at the same time", async () => {
  const factory = await open();
  const runs = [factory.control().run("Task"), factory.control().run("Task")];
  expect((await Promise.allSettled(runs)).map(({ status }) => status)).toEqual([
    "fulfilled",
    "rejected",
  ]);
  await flush();
  const answer = pending<string>();
  start.mockReturnValueOnce(answer.promise);
  await Promise.all([factory.see(session("s1")), factory.see(session("s1"))]);
  await Promise.all([factory.load(PATH), factory.see(session("s1"))]);
  expect(start).toHaveBeenCalledTimes(2);
  expect(statesIn(factory.control().record)).toEqual(["A done", "B starting"]);
  answer.resolve("s2");
  await flush();
  expect(statesIn(disk[PATH]!)).toEqual(["A done", "B working"]);
});

it("two Chiyos open never start the same agent", async () => {
  const [one, other] = [await open(), await open()];
  await one.control().run("Task");
  await flush();
  await expect(other.control().run("Another")).rejects.toContain("already going");
  await Promise.all([one.see(session("s1")), other.see(session("s1"))]);
  await flush();
  expect(log.filter((entry) => entry.startsWith("start"))).toEqual(["start A", "start B"]);
  for (const factory of [one, other]) {
    await factory.load(PATH);
    expect(statesIn(factory.control().record)).toEqual(["A done", "B working"]);
  }
});

it("keeps both what was edited and what moved at the same time", async () => {
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  const edited = drawn("A>B B>C");
  await Promise.all([factory.control().save(edited), factory.see(session("s1"))]);
  await flush();
  expect(disk[PATH]!.factory).toEqual(edited);
  expect(statesIn(disk[PATH]!)).toEqual(["A done", "B working"]);
  await factory.see(session("s2"));
  expect(activeRun(disk[PATH]!)).toBeNull();
});

it("an agent that answers after the run was stopped is stopped too, and nothing goes on", async () => {
  const factory = await open();
  const answer = pending<string>();
  start.mockReturnValueOnce(answer.promise);
  await factory.control().run("Task");
  await factory.control().stop();
  expect(stop).not.toHaveBeenCalled();
  stop.mockRejectedValueOnce("no answer");
  answer.resolve("s1");
  await flush();
  expect(stop).toHaveBeenCalledExactlyOnceWith("s1");
  expect(factory.control().error).toContain("A could not be stopped, and may still be working");
  await factory.see(session("s1"));
  expect(start).toHaveBeenCalledOnce();
});

it("stopping ends the agents at work, and says which one it could not", async () => {
  disk[PATH] = withFactory("A>dock B>dock");
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  stop.mockRejectedValueOnce("no answer");
  await expect(factory.control().stop()).rejects.toMatch(/^A could not be stopped/);
  expect(stop.mock.calls).toEqual([["s1"], ["s2"]]);
  expect(disk[PATH]!.runs[0]).toMatchObject({ stopped: true });
});

it("after Chiyo closed while starting, it asks the person instead of starting again", async () => {
  start.mockReturnValueOnce(pending<string>().promise);
  await (await open()).control().run("Task");
  const factory = await open();
  await factory.see();
  await factory.load(PATH);
  expect(start).toHaveBeenCalledOnce();
  const [step] = factory.control().record.runs[0]!.steps;
  expect(step?.error).toContain("may be running");
  await factory.control().decide(step!.id, { kind: "retry" });
  await flush();
  expect(statesIn(disk[PATH]!)).toEqual(["A working"]);
});

it("an agent that did not start says why, and is not tried again alone", async () => {
  start.mockRejectedValueOnce("claude took too long to respond. Check the board.");
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  await factory.see();
  expect(factory.control().record.runs[0]!.steps).toMatchObject([
    { state: "failed", error: "claude took too long to respond. Check the board." },
  ]);
  expect(start).toHaveBeenCalledOnce();
});

it("retries only after the old session was stopped, and only once", async () => {
  disk[PATH] = withFactory("A>B", { A: { needsApproval: true } });
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  await factory.see(session("s1"));
  const retry = () =>
    factory.control().decide(factory.control().record.runs[0]!.steps[0]!.id, { kind: "retry" });
  stop.mockRejectedValueOnce("no answer");
  await expect(retry()).rejects.toContain("could not be stopped");
  expect(start).toHaveBeenCalledOnce();
  const clicks = await Promise.allSettled([retry(), retry()]);
  expect(clicks.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  await flush();
  expect(start).toHaveBeenCalledTimes(2);
});

/** A run waiting for approval, and what its session looks like when the person passes it on. */
async function passing(now: Session | null, last: Partial<Message> = {}) {
  disk[PATH] = withFactory("A>B", { A: { needsApproval: true } });
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  await factory.see(session("s1"));
  log = [];
  sessions.mockResolvedValue(now ? [now] : []);
  conversation.mockResolvedValue({
    messages: [{ id: "1", from: "agent", text: "Done", endsTurn: true, ...last }],
    start: 0,
    end: 1,
  });
  const pass = () =>
    factory.control().decide(factory.control().record.runs[0]!.steps[0]!.id, {
      kind: "pass",
      outcome: null,
    });
  return { factory, pass };
}

it.each([
  ["nothing was written since", session("s1")],
  ["only metadata was written since", session("s1", "finished", 0)],
  ["its session is gone", null],
])("passes on what the person saw when %s", async (_, now) => {
  const { pass } = await passing(now);
  await pass();
  await flush();
  expect(log).toContain("start B");
});

it("does not pass on an agent that was answered and is at work", async () => {
  const { factory, pass } = await passing(session("s1", "working", 0));
  await expect(pass()).rejects.toBe("It went back to work. Pass it on when it ends.");
  expect(statesIn(factory.control().record)).toEqual(["A working"]);
});

it("does not pass on an answer that did not reach the file yet", async () => {
  const { factory, pass } = await passing(session("s1", "finished", 0), {
    from: "person",
    endsTurn: undefined,
  });
  await expect(pass()).rejects.toContain("went back to work");
  expect(statesIn(factory.control().record)).toEqual(["A approval"]);
});

it("shows a new result to the person before it moves on", async () => {
  const { factory, pass } = await passing(session("s1", "finished", 0), { text: "Better" });
  await expect(pass()).rejects.toContain("new result");
  expect(factory.control().record.runs[0]!.steps).toMatchObject([
    { state: "approval", result: "Better" },
  ]);
  await pass();
  await flush();
  expect(start.mock.lastCall?.[1]).toContain("Better");
});

it("shows a new result to the person even if another Chiyo saw it first", async () => {
  const better = session("s1", "finished", 0);
  const { factory, pass } = await passing(better, { text: "Better" });
  await (await open()).see(better);
  expect(disk[PATH]!.runs[0]!.steps).toMatchObject([{ state: "approval", result: "Better" }]);
  await expect(pass()).rejects.toContain("new result");
  expect(statesIn(factory.control().record)).toEqual(["A approval"]);
  expect(log.filter((entry) => entry.startsWith("start"))).toEqual([]);
});

it("does not pass on what it cannot check", async () => {
  const { factory, pass } = await passing(session("s1", "finished", 0));
  const live = vi.spyOn(backend, "liveSessions").mockResolvedValueOnce(null);
  await expect(pass()).rejects.toContain("Could not check");
  live.mockRestore();
  sessions.mockRejectedValueOnce("gone");
  await expect(pass()).rejects.toContain("Could not check");
  conversation.mockRejectedValueOnce("gone");
  await expect(pass()).rejects.toContain("Could not check");
  expect(log).toEqual([]);
  expect(statesIn(factory.control().record)).toEqual(["A approval"]);
});

it("a file that cannot be read is said, left alone, and does not stop other projects", async () => {
  load.mockImplementation(async (path) => {
    if (path === "/broken") throw "The file is invalid";
    return disk[path]!;
  });
  const broken = await open("/broken");
  expect(broken.control()).toMatchObject({ record: EMPTY_RECORD, error: "The file is invalid" });
  await expect(broken.control().save(drawn("A"))).rejects.toBe("The file is invalid");
  expect(save).not.toHaveBeenCalled();
  await broken.load(PATH);
  expect(broken.all()[PATH]).toMatchObject({ error: null });

  load.mockResolvedValue(withFactory("A"));
  await broken.load("/broken");
  expect(broken.control()).toMatchObject({ error: null, record: { factory: drawn("A") } });
});

it("waits while it does not know what the sessions do, and says so if that goes on", async () => {
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  const now = Date.now();
  await factory.move(PATH, null, now);
  expect(factory.control().error).toBeNull();
  await factory.move(PATH, null, now + 61_000);
  expect(factory.control().error).toContain("this run is waiting");
  await factory.see(session("s1", "working"));
  expect(factory.control().error).toBeNull();
  expect(start).toHaveBeenCalledOnce();
});

it("tries again later when a conversation could not be read", async () => {
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  conversation.mockRejectedValueOnce("gone for a moment");
  await factory.see(session("s1"));
  expect(statesIn(disk[PATH]!)).toEqual(["A working"]);
  await factory.see(session("s1"));
  expect(statesIn(disk[PATH]!)?.[0]).toBe("A done");
});

it("talks to one agent alone, and remembers the conversation", async () => {
  const factory = await open();
  await factory.control().talk("B", "How is it going?");
  expect(start).toHaveBeenCalledExactlyOnceWith(PATH, "B: How is it going?\n\nDo B.", {});
  expect(disk[PATH]).toMatchObject({ chats: { B: "s1" }, runs: [] });
  await expect(factory.control().talk("gone", "Hi")).rejects.toContain("no longer exists");
});

/** A run whose only agent hit a limit that ended long enough ago, before it is noticed. */
async function limited(over: Partial<Session> = {}) {
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  const startedAt = disk[PATH]!.runs[0]!.startedAt;
  const stuck: Session = {
    ...session("s1", "question"),
    limit: { text: "Limit reached", endsAt: startedAt + 1000 },
    reply: { id: "s1-whole", cwd: PATH },
    ...over,
  };
  sessions.mockResolvedValue([stuck]);
  return { factory, stuck, after: (ms: number) => factory.move(PATH, [stuck], startedAt + ms) };
}

it("continues the same conversation after a usage limit, once", async () => {
  const { factory, after } = await limited();
  await after(2000);
  expect(statesIn(disk[PATH]!)).toEqual(["A paused"]);
  expect(reply).not.toHaveBeenCalled();
  await Promise.all([after(62_000), after(62_000)]);
  await flush();
  expect(reply).toHaveBeenCalledExactlyOnceWith({ id: "s1-whole", cwd: PATH }, GO_ON);
  expect(start).toHaveBeenCalledOnce();
  expect(log.slice(-2)).toEqual(["saved A starting", "saved A working"]);
  expect(factory.control().error).toBeNull();
});

it("two Chiyos open continue it once", async () => {
  const { after, stuck } = await limited();
  const other = await open();
  await Promise.all([after(70_000), other.move(PATH, [stuck], Date.now() + 70_000)]);
  await flush();
  expect(reply).toHaveBeenCalledOnce();
});

it("trying again never stops an agent that another Chiyo already put back to work", async () => {
  const { factory, after } = await limited();
  await after(2000);
  const other = await open();
  await after(70_000);
  await flush();
  const { id } = other.control().record.runs[0]!.steps[0]!;
  expect(statesIn(other.control().record)).toEqual(["A paused"]);
  await expect(other.control().decide(id, { kind: "retry" })).rejects.toContain("no longer waiting");
  expect(stop).not.toHaveBeenCalled();
  expect(statesIn(factory.control().record)).toEqual(["A working"]);
});

it("does not send anything if it already went on", async () => {
  const { after, stuck } = await limited();
  sessions.mockResolvedValue([{ ...stuck, state: "working" }]);
  await after(70_000);
  await flush();
  expect(reply).not.toHaveBeenCalled();
  expect(statesIn(disk[PATH]!)).toEqual(["A working"]);
});

it.each([
  ["its conversation is open elsewhere", { reply: "open-elsewhere" as const }, null],
  ["the computer refuses", {}, "no answer"],
])("asks the person when it cannot go on because %s", async (_, over, refusal) => {
  const { factory, after } = await limited(over);
  if (refusal) reply.mockRejectedValue(refusal);
  await after(70_000);
  await flush();
  await after(140_000);
  await flush();
  expect(reply).toHaveBeenCalledTimes(refusal ? 1 : 0);
  const [step] = factory.control().record.runs[0]!.steps;
  expect(step).toMatchObject({ state: "failed", error: refusal ?? expect.stringContaining("cannot continue") });
});

it("stopping a paused run ends the agent that waits for the limit", async () => {
  const { factory, after } = await limited();
  await after(2000);
  await factory.control().stop();
  expect(stop).toHaveBeenCalledExactlyOnceWith("s1-whole");
});

const DAILY = { task: "Look for upkeep", time: "08:30", on: true };
const started = () => log.filter((entry) => entry.startsWith("start"));

/** A project set to start by itself, and the clock right before its time. */
async function daily(drawing = "A>B") {
  // Only the clock, because what the computer answers still takes its time.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2027, 0, 2, 7) });
  disk[PATH] = withFactory(drawing);
  const factory = await open();
  await factory.control().setDaily(DAILY);
  const at = (hours: number, minutes: number, seconds = 0) =>
    vi.setSystemTime(new Date(2027, 0, 2, hours, minutes, seconds));
  at(8, 29, 59);
  await factory.startDaily(PATH, []);
  expect(start).not.toHaveBeenCalled();
  return { factory, at };
}

afterEach(() => void vi.useRealTimers());

it("starts by itself at the set time, once, with refreshes at the same time", async () => {
  const { factory, at } = await daily();
  at(8, 30, 2);
  await Promise.all([factory.startDaily(PATH, []), factory.startDaily(PATH, [])]);
  await flush();
  await factory.startDaily(PATH, []);
  expect(log.slice(-3)).toEqual(["saved A starting", "start A", "saved A working"]);
  expect(started()).toHaveLength(1);
  expect(start.mock.lastCall![1]).toContain("Look for upkeep");
  expect(disk[PATH]!.runs).toMatchObject([{ task: "Look for upkeep", byItself: true }]);
});

it("two Chiyos open start it once, and so does one that is opened again in the same minute", async () => {
  const { factory, at } = await daily();
  const other = await open();
  at(8, 30, 2);
  await Promise.all([factory.startDaily(PATH, []), other.startDaily(PATH, [])]);
  await flush();
  const again = await open();
  await again.control().stop();
  await again.startDaily(PATH, []);
  await flush();
  expect(started()).toEqual(["start A"]);
  expect(disk[PATH]!.runs).toHaveLength(1);
});

it("does not start when the computer wakes up in the middle of a refresh", async () => {
  const { factory, at } = await daily();
  at(8, 30, 2);
  // Something else is being saved when it goes to sleep.
  const answer = pending<boolean>();
  save.mockReturnValueOnce(answer.promise);
  const saving = factory.control().save(drawn("A>B B>C"));
  const refresh = factory.startDaily(PATH, []);
  at(11, 0);
  disk[PATH] = { ...disk[PATH]!, version: disk[PATH]!.version + 1 };
  answer.resolve(true);
  await Promise.all([saving, refresh]);
  await flush();
  expect(start).not.toHaveBeenCalled();
  expect(disk[PATH]!.daily!.missed!.why).toContain("probably closed");
});

it("sends nothing if another Chiyo turned it off a moment before", async () => {
  const { factory, at } = await daily();
  await (await open()).control().setDaily({ ...DAILY, on: false });
  at(8, 30, 2);
  await factory.startDaily(PATH, []);
  await flush();
  expect(start).not.toHaveBeenCalled();
});

it("sends nothing when it could not save, and tries again while it is not late", async () => {
  const { factory, at } = await daily();
  at(8, 30, 2);
  save.mockRejectedValueOnce("The disk is full");
  await factory.startDaily(PATH, []);
  await flush();
  expect(start).not.toHaveBeenCalled();
  expect(factory.control().error).toBe("The disk is full");
  await factory.startDaily(PATH, []);
  await flush();
  expect(started()).toEqual(["start A"]);
});

it("waits to know whether the last task ended before it says that it did not start", async () => {
  const { factory, at } = await daily("A>dock");
  await factory.control().run("Earlier");
  await flush();
  at(8, 30, 2);
  await factory.startDaily(PATH, null);
  expect(disk[PATH]!.daily!.missed).toBeNull();
  await factory.see(session("s1", "finished", 0));
  await factory.startDaily(PATH, [session("s1", "finished", 0)]);
  await flush();
  expect(started()).toHaveLength(2);
});

it("does not wait for that when nothing was going on", async () => {
  const { factory, at } = await daily();
  at(8, 30, 2);
  await factory.startDaily(PATH, null);
  await flush();
  expect(started()).toEqual(["start A"]);
});

it("a start that failed waits for the person, and is not tried again", async () => {
  const { factory, at } = await daily();
  at(8, 30, 2);
  start.mockRejectedValueOnce("Workspace not trusted.");
  await factory.startDaily(PATH, []);
  await flush();
  await factory.startDaily(PATH, []);
  await flush();
  expect(start).toHaveBeenCalledOnce();
  expect(disk[PATH]!.runs[0]!.steps).toMatchObject([{ state: "failed", error: "Workspace not trusted." }]);
});

it("keeps the schedule when the factory is saved at the same time", async () => {
  const { factory } = await daily();
  const edited = drawn("A>B B>C");
  const other = await open();
  await Promise.all([
    factory.control().save(edited),
    other.control().setDaily({ ...DAILY, time: "09:15" }),
  ]);
  expect(disk[PATH]).toMatchObject({ factory: edited, daily: { time: "09:15", on: true } });
});

it("reads what a step spent once, when it takes its result", async () => {
  tokens.mockResolvedValueOnce(84_000);
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  await factory.see(session("s1", "working"));
  expect(tokens).not.toHaveBeenCalled();
  await factory.see(session("s1"));
  await flush();
  await factory.see(session("s1"), session("s2", "working"));
  expect(tokens).toHaveBeenCalledExactlyOnceWith(session("s1").transcript);
  expect(disk[PATH]!.runs[0]!.steps).toMatchObject([{ tokens: 84_000 }, { state: "working" }]);
});

it("the run goes on without what a step spent when it cannot be read", async () => {
  tokens.mockRejectedValueOnce("The file is broken");
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  await factory.see(session("s1"));
  await flush();
  expect(statesIn(disk[PATH]!)).toEqual(["A done", "B working"]);
  expect(disk[PATH]!.runs[0]!.steps[0]!.tokens).toBeUndefined();
});

it("does not read what a step spent while there is no result", async () => {
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  conversation.mockResolvedValue({ messages: [], start: 0, end: 0 });
  await factory.see(session("s1"));
  expect(tokens).not.toHaveBeenCalled();
});

/** A session with nothing to do, whose process is still there. */
const idle = (id: string, ago?: number): Session => ({
  ...session(id, "finished", ago),
  isIdle: true,
});

/** A run where B is at work with what A did. What the computer says now can be set apart. */
async function handedOn(now: Session[] = [idle("s1")]) {
  const factory = await open();
  await factory.control().run("Task");
  await flush();
  await factory.see(idle("s1"));
  await flush();
  sessions.mockResolvedValue(now);
  const refresh = async (...seen: Session[]) => {
    await factory.see(...(seen.length > 0 ? seen : [idle("s1"), session("s2", "working")]));
    await flush();
  };
  return { factory, refresh };
}

it("stops an agent once the next one is at work with its result, and never the last one", async () => {
  const { factory, refresh } = await handedOn();
  expect(statesIn(disk[PATH]!)).toEqual(["A done", "B working"]);
  expect(stop).not.toHaveBeenCalled();
  await refresh();
  expect(stop.mock.calls).toEqual([["s1-whole"]]);
  await refresh(session("s1", "finished", 0), idle("s2"));
  expect(activeRun(disk[PATH]!)).toBeNull();
  sessions.mockResolvedValue([idle("s2")]);
  await refresh(session("s1", "finished", 0), idle("s2"));
  expect(stop).toHaveBeenCalledOnce();
  // What stopping wrote to its file moved nothing.
  expect(start).toHaveBeenCalledTimes(2);
  expect(statesIn(factory.control().record)).toEqual(["A done", "B done"]);
});

it.each([
  ["waits for the person", session("s1", "question")],
  ["was answered and is at work", session("s1", "working")],
  ["is open elsewhere, or already ended", session("s1")],
])("leaves alone an agent that %s", async (_, one) => {
  // Both when the refresh sees it, and when it changed right after that.
  const late = await handedOn([one]);
  await late.refresh();
  sessions.mockResolvedValue([idle("s1")]);
  await late.refresh(one, session("s2", "working"));
  expect(stop).not.toHaveBeenCalled();
  // Until it is idle again with the same result, as when only a window was closed.
  await late.refresh();
  expect(stop).toHaveBeenCalledOnce();
});

it("leaves alone an agent that the person talked with after its result, and reads it once", async () => {
  const { refresh } = await handedOn([idle("s1", 0)]);
  conversation.mockClear().mockResolvedValue({
    messages: [{ id: "2", from: "agent", text: "You are welcome", endsTurn: true }],
    start: 0,
    end: 1,
  });
  await refresh();
  await refresh();
  expect(stop).not.toHaveBeenCalled();
  expect(conversation).toHaveBeenCalledOnce();
});

it("stops one with only metadata after its result, but not before it can read that", async () => {
  const { refresh } = await handedOn([idle("s1", 0)]);
  conversation.mockRejectedValueOnce("gone for a moment");
  await refresh();
  expect(stop).not.toHaveBeenCalled();
  await refresh();
  expect(stop).toHaveBeenCalledOnce();
});

it("an agent that could not be stopped changes nothing, and is not tried at every refresh", async () => {
  const { factory, refresh } = await handedOn();
  stop.mockRejectedValue("no answer");
  await refresh();
  log = [];
  await refresh();
  expect(stop).toHaveBeenCalledOnce();
  expect(factory.control().error).toBeNull();
  expect(log).toEqual([]);
  await refresh(idle("s1"), idle("s2"));
  expect(activeRun(disk[PATH]!)).toBeNull();
});

it("stops what was left when Chiyo closed, one at each refresh, even if the run ended", async () => {
  disk[PATH] = withFactory("A>B B>C");
  const { refresh } = await handedOn([]);
  await refresh(session("s1"), idle("s2"));
  await refresh(session("s1"), session("s2"), idle("s3"));
  expect(activeRun(disk[PATH]!)).toBeNull();
  expect(stop).not.toHaveBeenCalled();

  const all = [idle("s1"), idle("s2"), idle("s3")];
  sessions.mockResolvedValue(all);
  const again = await open();
  for (const stopped of [["s1-whole"], ["s1-whole", "s2-whole"], ["s1-whole", "s2-whole"]]) {
    await again.see(...all);
    await flush();
    expect(stop.mock.calls.flat()).toEqual(stopped);
  }
});

it("does not read again what an agent spent when it only stops it", async () => {
  tokens.mockResolvedValue(84_000);
  const { refresh } = await handedOn([idle("s1", 0)]);
  await refresh();
  expect(stop).toHaveBeenCalledOnce();
  // What stopping wrote to its file is not news either.
  await refresh(session("s1", "finished", 0), session("s2", "working"));
  expect(tokens).toHaveBeenCalledOnce();
  expect(disk[PATH]!.runs[0]!.steps[0]!.tokens).toBe(84_000);
});

it("at the ceiling, an agent stays until the next one starts with its result", async () => {
  await (await open()).control().run("Task");
  await flush();
  disk[PATH]!.runs[0]!.ceiling = 1;
  const factory = await open();
  const refresh = async (...seen: Session[]) => {
    await factory.see(...seen);
    await flush();
  };
  sessions.mockResolvedValue([idle("s1")]);
  await refresh(idle("s1"));
  await refresh(idle("s1"));
  const [, asking] = factory.control().record.runs[0]!.steps;
  expect(asking).toMatchObject({ state: "failed", atCeiling: true });
  expect(stop).not.toHaveBeenCalled();

  await factory.control().decide(asking!.id, { kind: "retry" });
  await flush();
  await refresh(idle("s1"), session("s2", "working"));
  expect(stop.mock.calls).toEqual([["s1-whole"]]);
  expect(statesIn(disk[PATH]!)).toEqual(["A done", "B working"]);
  // The one that was stopped still counts.
  expect(disk[PATH]!.runs[0]!.ceiling).toBe(21);
});

it("a daily run gives back what the one before it left, and keeps the last one of that", async () => {
  const { factory, at } = await daily("A>C B>C");
  const refresh = async (...seen: Session[]) => {
    sessions.mockResolvedValue(seen);
    await factory.see(...seen);
    await factory.startDaily(PATH, seen);
    await flush();
  };
  await factory.control().run("Earlier");
  await flush();
  await refresh(idle("s1", 0), idle("s2", 0));
  at(8, 30, 2);
  const left = [idle("s1", 62_000), idle("s2", 62_000), idle("s3", 0)];
  // The first one is stopped here, in the same refresh that starts the daily run.
  await refresh(...left);
  expect(disk[PATH]!.runs).toMatchObject([{ byItself: true }, { task: "Earlier" }]);
  for (let times = 0; times < 3; times++) await refresh(...left);
  expect(stop.mock.calls.flat()).toEqual(["s1-whole", "s2-whole"]);
});

it("a daily run says what it spent, asks at 20 steps, and then the next day it does not start", async () => {
  const { factory } = await daily([..."ABCDEFGHIJKLMNOPQRSTU"].map((name) => `${name}>dock`).join(" "));
  tokens.mockResolvedValue(84_000);
  vi.setSystemTime(new Date(2027, 0, 2, 8, 30, 2));
  await factory.startDaily(PATH, []);
  await flush();
  expect(start).toHaveBeenCalledTimes(20);
  await factory.see(session("s1", "finished", -1000));
  const [run] = disk[PATH]!.runs;
  expect(run).toMatchObject({ byItself: true, endedAt: null });
  expect(run!.steps[0]).toMatchObject({ state: "done", tokens: 84_000 });
  expect(run!.steps[20]).toMatchObject({ state: "failed", atCeiling: true });

  vi.setSystemTime(new Date(2027, 0, 3, 8, 30, 2));
  await factory.startDaily(PATH, []);
  await flush();
  expect(start).toHaveBeenCalledTimes(20);
  expect(disk[PATH]!.daily!.missed!.why).toBe("The last task was waiting for you.");
});

it("the run goes on when what a step spent takes too long, and a late answer changes nothing", async () => {
  vi.useFakeTimers();
  try {
    const late = pending<number>();
    tokens.mockReturnValueOnce(late.promise);
    const factory = await open();
    await factory.control().run("Task");
    await vi.advanceTimersByTimeAsync(0);
    void factory.see(session("s1"));
    await vi.advanceTimersByTimeAsync(4_000);
    expect(statesIn(disk[PATH]!)).toEqual(["A working"]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(statesIn(disk[PATH]!)).toEqual(["A done", "B working"]);
    log = [];
    late.resolve(84_000);
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toEqual([]);
    expect(disk[PATH]!.runs[0]!.steps[0]!.tokens).toBeUndefined();
    // One that answers in time leaves no timer behind.
    await factory.see(session("s2"));
    expect(statesIn(disk[PATH]!)).toEqual(["A done", "B done"]);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

const refresh = async (factory: { load(path: string): Promise<void> }) => {
  await factory.load(PATH);
  await flush();
};

/** An agent started, but the disk refused to keep it. */
async function startUnsaved() {
  const factory = await open();
  const answer = pending<string>();
  start.mockReturnValueOnce(answer.promise);
  await factory.control().run("Task");
  save.mockRejectedValueOnce("The disk is full");
  return { factory, answer };
}

it("an agent whose start could not be saved is not lost when another Chiyo saves something", async () => {
  const { factory, answer } = await startUnsaved();
  const other = await open();
  answer.resolve("s1");
  await flush();
  expect(factory.control().error).toBe("The disk is full");
  await other.control().save(drawn("A>B B>C"));

  await refresh(factory);
  expect(disk[PATH]?.runs[0]?.steps).toMatchObject([{ state: "working", sessionId: "s1" }]);
  expect(factory.control().error).toBeNull();
  expect(factory.control().record).toEqual(disk[PATH]);
  await factory.see(session("s1"));
  await flush();
  expect(statesIn(factory.control().record)).toEqual(["A done", "B working"]);
  expect(start).toHaveBeenCalledTimes(2);
});

it("keeps trying to save that an agent started, and says why it cannot", async () => {
  const { factory, answer } = await startUnsaved();
  save.mockRejectedValueOnce("The disk is still full");
  answer.resolve("s1");
  await flush();
  // Another project does not try again for this one.
  await factory.load("/projects/other");
  await flush();
  expect(factory.control().error).toBe("The disk is full");
  await refresh(factory);
  expect(factory.control().error).toBe("The disk is still full");
  await refresh(factory);
  expect(factory.control().error).toBeNull();
  expect(statesIn(disk[PATH]!)).toEqual(["A working"]);
  expect(start).toHaveBeenCalledOnce();
});

it("once saved, that an agent started does not undo what came after", async () => {
  disk[PATH] = withFactory("A>B", { A: { needsApproval: true } });
  const { factory, answer } = await startUnsaved();
  answer.resolve("s1");
  await flush();
  await refresh(factory);
  await factory.see(session("s1"));
  expect(statesIn(factory.control().record)).toEqual(["A approval"]);
  const saves = save.mock.calls.length;
  await refresh(factory);
  expect(statesIn(factory.control().record)).toEqual(["A approval"]);
  expect(save).toHaveBeenCalledTimes(saves);
});

it("an agent whose start could not be saved is stopped if another Chiyo stopped the run", async () => {
  const { factory, answer } = await startUnsaved();
  const other = await open();
  answer.resolve("s1");
  await flush();
  await other.control().stop();
  expect(stop).not.toHaveBeenCalled();
  await refresh(factory);
  expect(stop).toHaveBeenCalledExactlyOnceWith("s1");
});

it("does not bring back an agent that the person went on without in another Chiyo", async () => {
  const { factory, answer } = await startUnsaved();
  const other = await open();
  answer.resolve("s1");
  await flush();
  // To the one that opened in the middle, it may or may not have started.
  const [step] = other.control().record.runs[0]!.steps;
  await other.control().decide(step!.id, { kind: "pass", outcome: null });
  await refresh(factory);
  expect(statesIn(factory.control().record)).toEqual(["A done"]);
  expect(factory.control().record.runs[0]?.endedAt).not.toBeNull();
});

it("does not mix up an agent with the one that started when it was tried again", async () => {
  const { factory, answer } = await startUnsaved();
  const other = await open();
  answer.resolve("s1");
  await flush();
  const [step] = other.control().record.runs[0]!.steps;
  start.mockResolvedValueOnce("s2");
  await new Promise((resolve) => setTimeout(resolve, 2));
  await other.control().decide(step!.id, { kind: "retry" });
  await flush();
  await refresh(factory);
  expect(disk[PATH]?.runs[0]?.steps).toMatchObject([{ state: "working", sessionId: "s2" }]);
});

/** A factory of one agent, so that a run ends with one session. */
async function withTasks(...tasks: string[]) {
  disk[PATH] = withFactory("A>dock");
  const factory = await open();
  for (const task of tasks) await factory.control().addToBacklog(task);
  return {
    ...factory,
    /** What the board does at each refresh. */
    async refresh(...seen: Session[]) {
      await factory.see(...seen);
      await factory.startNext(PATH);
      await flush();
    },
  };
}
const left = () => disk[PATH]!.backlog?.tasks.map(({ task }) => task);
const tasksRun = () => disk[PATH]!.runs.map(({ task }) => task);

it("goes through the backlog in order, one task at a time, after one click", async () => {
  const factory = await withTasks("One", "Two", " Three ");
  await factory.refresh();
  expect(start).not.toHaveBeenCalled();

  await factory.control().setBacklogOn(true);
  await flush();
  expect([tasksRun(), left()]).toEqual([["One"], ["Two", "Three"]]);
  await factory.refresh(session("s1", "working"));
  expect(start).toHaveBeenCalledOnce();

  await factory.refresh(session("s1"));
  expect([tasksRun(), left()]).toEqual([["Two", "One"], ["Three"]]);
  await factory.control().addToBacklog("Four");
  await factory.refresh(session("s2"));
  await factory.refresh(session("s3"));
  expect(tasksRun()).toEqual(["Four", "Three", "Two", "One"]);
  await factory.refresh(session("s4"));
  expect(disk[PATH]!.backlog).toEqual({ tasks: [], on: false });
  expect(start).toHaveBeenCalledTimes(4);
  // The person clicked for the first one.
  expect(disk[PATH]!.runs.map(({ followsOn }) => followsOn)).toEqual([true, true, true, undefined]);
});

it("starts the backlog after the task that is going on", async () => {
  const factory = await withTasks("Two");
  await factory.control().run("One");
  await flush();
  await factory.control().setBacklogOn(true);
  expect(tasksRun()).toEqual(["One"]);
  await factory.refresh(session("s1"));
  expect(tasksRun()).toEqual(["Two", "One"]);
});

it("a task that waits for the person holds the backlog", async () => {
  const factory = await withTasks("One", "Two");
  start.mockRejectedValueOnce("Not trusted");
  await factory.control().setBacklogOn(true);
  await flush();
  await factory.refresh();
  expect([tasksRun(), left()]).toEqual([["One"], ["Two"]]);
  await factory.control().decide(activeRun(disk[PATH]!)!.steps[0]!.id, { kind: "pass", outcome: null });
  await factory.refresh();
  expect(tasksRun()).toEqual(["Two", "One"]);
});

it("pausing lets the task end, and stopping it pauses the backlog", async () => {
  const factory = await withTasks("One", "Two", "Three");
  await factory.control().setBacklogOn(true);
  await flush();
  await factory.control().setBacklogOn(false);
  await factory.refresh(session("s1"));
  expect([tasksRun(), left()]).toEqual([["One"], ["Two", "Three"]]);
  expect(stop).not.toHaveBeenCalled();

  await factory.control().setBacklogOn(true);
  await flush();
  await factory.control().stop();
  await factory.refresh(session("s2"));
  expect(disk[PATH]!.backlog).toMatchObject({ on: false, tasks: [{ task: "Three" }] });
  expect(start).toHaveBeenCalledTimes(2);
});

it("two Chiyos open, or one opened again, start each task of the backlog once", async () => {
  const factory = await withTasks("One", "Two");
  await factory.control().setBacklogOn(true);
  await flush();
  const other = await open();
  await Promise.all([factory.see(session("s1")), other.see(session("s1"))]);
  await Promise.all([factory.startNext(PATH), other.startNext(PATH), factory.startNext(PATH)]);
  await flush();
  const again = await open();
  await again.startNext(PATH);
  await flush();
  expect(start).toHaveBeenCalledTimes(2);
  expect([tasksRun(), left()]).toEqual([["Two", "One"], []]);
});

it("keeps the task in the backlog when its start could not be saved", async () => {
  const factory = await withTasks("One", "Two");
  await factory.control().setBacklogOn(true);
  await flush();
  await factory.see(session("s1"));
  save.mockRejectedValueOnce("The disk is full");
  await factory.startNext(PATH);
  expect(factory.control().error).toBe("The disk is full");
  expect(left()).toEqual(["Two"]);
  expect(start).toHaveBeenCalledOnce();
  await factory.refresh();
  expect([tasksRun(), left()]).toEqual([["Two", "One"], []]);
});

it("does not start a backlog that cannot run, and turns it off if the factory was changed", async () => {
  const factory = await withTasks();
  await expect(factory.control().setBacklogOn(true)).rejects.toBe("Add a task first.");
  await expect(factory.control().addToBacklog("  ")).rejects.toBe("Write the task first.");
  await factory.control().addToBacklog("One");
  await factory.control().addToBacklog("Two");
  await factory.control().setBacklogOn(true);
  await flush();
  await factory.control().save(EMPTY_RECORD.factory);
  await factory.refresh(session("s1"));
  expect(disk[PATH]!.backlog).toMatchObject({ on: false, tasks: [{ task: "Two" }] });
  await expect(factory.control().setBacklogOn(true)).rejects.toBe("Add an agent first.");
  expect(start).toHaveBeenCalledOnce();
});

it("removes a task, and says so if it already started", async () => {
  const factory = await withTasks("One", "Two");
  const [one, two] = disk[PATH]!.backlog!.tasks;
  await factory.control().removeFromBacklog(two!.id);
  expect(left()).toEqual(["One"]);
  await factory.control().setBacklogOn(true);
  await expect(factory.control().removeFromBacklog(one!.id)).rejects.toContain("no longer in the backlog");
});

it("the sessions of a backlog that hold a result stay on the board", async () => {
  const factory = await withTasks("One", "Two");
  await factory.control().setBacklogOn(true);
  await flush();
  await factory.refresh(session("s1"));
  expect(sessionsOf(disk[PATH]!)).toEqual(["s2", "s1-whole"]);
});
