import { describe, expect, it } from "vitest";
import type { Agent, Run, Step } from "./factory";
import { drawn } from "./factory-drawing";
import {
  advance,
  decide,
  handedOver,
  MAX_STEPS,
  newRun,
  notStarted,
  reopened,
  started,
  stopped,
} from "./factory-run";
import { spentIn } from "./spending";
import type { Message, Session } from "./types";

const MINUTE = 60_000;
const PROJECT = "/projects/game";

/** A run whose sessions do what the test says. `now` advances one minute at each of them. */
function running(drawing: string, over?: Record<string, Partial<Agent>>, startAt?: string) {
  let now = 0;
  let run = newRun({ id: "run", path: PROJECT }, "Add music", drawn(drawing, over), startAt, now);
  const stepOf = (name: string): Step => {
    const step = run.steps.findLast(({ agentId }) => agentId === name);
    if (!step) throw new Error(`${name} was not reached`);
    return step;
  };
  const resumed: string[] = [];
  /** As the one who starts the sessions does. */
  const start = () => {
    for (const step of run.steps) {
      if (step.state !== "starting") continue;
      if (step.sessionId) resumed.push(step.agentId);
      run = started(run, step, step.sessionId ?? `session-${step.id}`);
    }
  };
  start();
  const session = (name: string, seen: Partial<Session> = {}): Session => ({
    id: `session-${stepOf(name).id}-whole`,
    provider: "Claude Code",
    state: "finished",
    title: name,
    branch: `branch-${name}`,
    cwd: `/worktrees/${name}`,
    // Long enough ago for its last words to be in the file.
    lastActivity: now - MINUTE / 2,
    resumeCommand: "",
    reply: "unknown",
    transcript: { format: "claude-code", file: "" },
    ...seen,
  });
  const see = (name: string, seen: Partial<Session> | null, last: Partial<Message> | null, tokens?: number) => {
    now += MINUTE;
    const message = last && ({ id: "1", from: "agent", text: "", ...last } as Message);
    const one = {
      stepId: stepOf(name).id,
      session: seen && session(name, seen),
      last: message,
      tokens,
    };
    run = advance(run, [one], now);
    start();
  };
  return {
    see,
    resumed,
    /** Nothing new happens until then. */
    wait(until: number) {
      now = until;
      run = advance(run, [], now);
      start();
    },
    ends: (name: string, text = `${name} did it`, seen: Partial<Session> = {}, tokens?: number) =>
      see(name, seen, { text, endsTurn: true }, tokens),
    decide(name: string, decision: Parameters<typeof decide>[2]) {
      run = decide(run, stepOf(name).id, decision, now);
      start();
    },
    step: stepOf,
    change: (next: (run: Run) => Run) => void (run = next(run)),
    get run() {
      return run;
    },
    get now() {
      return now;
    },
    /** Who is at work now. */
    get working() {
      return run.steps.filter(({ state }) => state === "working").map(({ agentId }) => agentId);
    },
    times: (name: string) => run.steps.filter(({ agentId }) => agentId === name).length,
  };
}

describe("who works when", () => {
  it("goes down a line and ends", () => {
    const line = running("A>B B>dock");
    expect(line.working).toEqual(["A"]);
    line.ends("A");
    expect(line.working).toEqual(["B"]);
    expect(line.run.endedAt).toBeNull();
    line.ends("B");
    expect(line.run).toMatchObject({ endedAt: line.now, stopped: false });
    expect(line.step("B")).toMatchObject({ state: "done", result: "B did it" });
  });

  it("joins branches, whichever ends first and however long each one is", () => {
    const line = running("P>A P>B A>A2 A2>Join B>Join");
    line.ends("P");
    expect(line.working).toEqual(["A", "B"]);
    line.ends("B");
    expect(line.step("Join").state).toBe("ready");
    line.ends("A");
    expect(line.working).toEqual(["A2"]);
    line.ends("A2");
    expect(line.working).toEqual(["Join"]);
    expect(line.times("Join")).toBe(1);
    expect(line.step("Join").from).toEqual([line.step("B").id, line.step("A2").id]);
  });

  it("does not wait for a branch that was not taken", () => {
    const line = running("P-small>A P-big>B A>Join B>Join");
    line.ends("P", "Outcome: big");
    expect(line.working).toEqual(["B"]);
    line.ends("B");
    expect(line.working).toEqual(["Join"]);
    expect(line.times("A")).toBe(0);
  });

  it("repeats a loop until the outcome takes it out", () => {
    const line = running("Plan>Build Build>Review Review-changes>Build Review-approved>dock");
    line.ends("Plan");
    line.ends("Build");
    line.ends("Review", "Outcome: changes");
    expect(line.working).toEqual(["Build"]);
    line.ends("Build");
    line.ends("Review", "Outcome: approved");
    expect(line.run.endedAt).not.toBeNull();
    expect([line.times("Build"), line.times("Review")]).toEqual([2, 2]);
  });

  it("a reviewer with only a way back can approve", () => {
    const line = running("Build>Review Review-changes>Build", {}, "Build");
    line.ends("Build");
    line.ends("Review", "Outcome: done");
    expect(line.run.endedAt).not.toBeNull();
  });

  it.each(["A>C B>C P>A P>B C-changes>A C-changes>B", "C-changes>P P>A P>B A-ok>C B-ok>C"])(
    "branches work at the same time and join inside a loop, in every turn: %s",
    (drawing) => {
      const line = running(`${drawing} C-approved>dock`, {}, "P");
      line.ends("P");
      for (const turn of [1, 2]) {
        expect(line.working).toEqual(["A", "B"]);
        line.ends("A", "Outcome: ok");
        expect(line.working).toEqual(["B"]);
        line.ends("B", "Outcome: ok");
        expect(line.working).toEqual(["C"]);
        expect(line.times("C")).toBe(turn);
        line.ends("C", "Outcome: changes");
        if (line.working[0] === "P") line.ends("P");
      }
    },
  );

  it("a reviewer that also gets the plan waits for the work, in any drawing order", () => {
    for (const belts of ["Plan>Review Plan>Build", "Plan>Build Plan>Review"]) {
      const line = running(`${belts} Build>Review Review-changes>Build`);
      line.ends("Plan");
      expect(line.working).toEqual(["Build"]);
      line.ends("Build");
      expect(line.working).toEqual(["Review"]);
      expect(line.step("Review").from).toHaveLength(2);
    }
  });

  it("what reaches the dock does not end a run with a branch still at work", () => {
    const line = running("P>A P>B A>dock B>dock");
    line.ends("P");
    line.ends("A");
    expect(line.run.endedAt).toBeNull();
    line.ends("B");
    expect(line.run.endedAt).not.toBeNull();
  });

  it("starts where the person says when everybody is in a loop", () => {
    expect(() => running("A>B B>A")).toThrow("Choose where it starts");
    expect(running("A>B B>A", {}, "B").working).toEqual(["B"]);
  });
});

describe("an agent with two turns to do", () => {
  /** B failed, and then a loop sent it work again. */
  const twice = () => {
    const line = running("P>A P>B A-changes>P A-ok>dock B>dock", undefined, "P");
    line.ends("P");
    line.see("B", {}, null);
    line.ends("A", "Outcome: changes");
    line.ends("P");
    line.ends("A", "Outcome: ok");
    return line;
  };
  const failed = (line: ReturnType<typeof twice>) =>
    line.run.steps.find(({ state }) => state === "failed")?.id ?? "";

  it("does the one that is tried again first, and then the other", () => {
    const line = twice();
    expect(line.working).toEqual([]);
    const first = failed(line);
    line.change((run) => decide(run, first, { kind: "retry" }, line.now));
    line.wait(line.now + MINUTE);
    expect(line.run.steps.filter(({ state }) => state === "working").map(({ id }) => id)).toEqual([first]);

    const session = { id: `session-${first}-whole`, state: "finished", lastActivity: line.now } as Session;
    const last = { id: "1", from: "agent", text: "Done", endsTurn: true } as Message;
    line.change((run) => advance(run, [{ stepId: first, session, last }], line.now));
    line.wait(line.now + MINUTE);
    expect(line.working).toEqual(["B"]);
    expect(line.step("B").id).not.toBe(first);
    line.ends("B");
    expect(line.run.endedAt).not.toBeNull();
  });

  it("does the other at once if the person goes on without the first", () => {
    const line = twice();
    line.change((run) => decide(run, failed(line), { kind: "pass", outcome: null }, line.now));
    line.wait(line.now + MINUTE);
    expect(line.working).toEqual(["B"]);
  });
});

describe("the limit", () => {
  const stuck = () => {
    const line = running("A>B B>A", {}, "A");
    for (const name of ["A", "B", "A", "B", "A", "B"]) line.ends(name);
    return line;
  };

  it("stops and asks the person after 3 times", () => {
    const line = stuck();
    expect(line.working).toEqual([]);
    expect(line.run.endedAt).toBeNull();
    expect(line.step("A")).toMatchObject({
      state: "failed",
      startedAt: null,
      error: "It already worked 3 times in this run.",
    });
  });

  it("each retry gives one more time, and only one", () => {
    const line = stuck();
    line.change(reopened);
    line.decide("A", { kind: "retry" });
    expect(line.working).toEqual(["A"]);
    line.ends("A");
    expect(line.step("B").state).toBe("failed");
    line.decide("B", { kind: "retry" });
    line.ends("B");
    expect(line.step("A").state).toBe("failed");
  });

  it("passing leaves it as it is, and the run ends", () => {
    const line = stuck();
    line.decide("A", { kind: "pass", outcome: null });
    expect(line.run.endedAt).not.toBeNull();
  });

  it("counts together what comes from two loops", () => {
    const line = running("A-x>B A-y>C B>A C>A", {}, "A");
    for (const way of ["B", "C"]) {
      line.ends("A", `Outcome: ${way === "B" ? "x" : "y"}`);
      line.ends(way);
    }
    line.ends("A", "Outcome: x");
    line.ends("B");
    expect(line.step("A").state).toBe("failed");
  });
});

describe("what needs the person", () => {
  it("waits for approval, and then delivers", () => {
    const line = running("A>B", { A: { needsApproval: true } });
    line.ends("A");
    expect(line.step("A").state).toBe("approval");
    expect(line.working).toEqual([]);
    line.decide("A", { kind: "pass", outcome: null });
    expect(line.working).toEqual(["B"]);
    expect(() => line.decide("A", { kind: "pass", outcome: null })).toThrow("no longer waiting");
  });

  it("does not guess a missing outcome", () => {
    const line = running("A-changes>B A-approved>C");
    line.ends("A", "It looks approved to me");
    expect(line.step("A").state).toBe("choice");
    expect(() => line.decide("A", { kind: "pass", outcome: null })).toThrow("Choose where");
    expect(() => line.decide("A", { kind: "pass", outcome: "other" })).toThrow("Choose where");
    line.decide("A", { kind: "pass", outcome: "approved" });
    expect(line.working).toEqual(["C"]);
  });

  it("the person can change the outcome while approving", () => {
    const line = running("A-changes>B A-approved>C", { A: { needsApproval: true } });
    line.ends("A", "Outcome: approved");
    expect(line.step("A")).toMatchObject({ state: "approval", outcome: "approved" });
    line.decide("A", { kind: "pass", outcome: "changes" });
    expect(line.working).toEqual(["B"]);
  });

  it("holds what comes after it, but not the other branches", () => {
    const line = running("P>A P>B A>Join B>B2 B2>Join", { A: { needsApproval: true } });
    line.ends("P");
    line.ends("A");
    line.ends("B");
    line.ends("B2");
    expect(line.step("Join").state).toBe("ready");
    line.decide("A", { kind: "pass", outcome: null });
    expect(line.working).toEqual(["Join"]);
  });

  it("goes back to work when the person answers it there, and the new result counts", () => {
    const line = running("A>B", { A: { needsApproval: true } });
    line.ends("A", "First try");
    line.see("A", { state: "working" }, null);
    expect(line.working).toEqual(["A"]);
    line.ends("A", "Second try");
    expect(line.step("A")).toMatchObject({ state: "approval", result: "Second try" });
    // Too quick to have been seen at work.
    line.ends("A", "Third try");
    expect(line.step("A").result).toBe("Third try");
  });

  it("retries in a new session, once", () => {
    const line = running("A>B", { A: { needsApproval: true } });
    line.ends("A");
    const { id } = line.step("A");
    line.change((run) => decide(run, id, { kind: "retry" }, line.now));
    expect(line.step("A")).toMatchObject({ id, state: "starting", sessionId: null, result: null });
    expect(() => line.decide("A", { kind: "retry" })).toThrow("no longer waiting");
    expect(line.times("A")).toBe(1);
  });

  it("goes on without an agent that failed", () => {
    const line = running("P>A P>B A>Join B>Join");
    line.ends("P");
    line.see("A", {}, { text: "Usage limit reached" });
    expect(line.step("A")).toMatchObject({ state: "failed", error: "Usage limit reached" });
    line.ends("B");
    line.decide("A", { kind: "pass", outcome: null });
    expect(line.step("Join")).toMatchObject({ state: "working", from: [line.step("B").id] });
  });
});

describe("a usage limit", () => {
  const HOUR = 60 * MINUTE;
  const text = "You've hit your 5-hour limit";
  /** As Claude Code leaves a session that hit one, in the background. */
  const hits = (endsAt: number) => ({ state: "question", limit: { text, endsAt } }) as const;

  it("pauses the run, which goes on in the same session when it ends", () => {
    const line = running("A>B");
    line.see("A", hits(HOUR), null);
    const { id, sessionId } = line.step("A");
    expect(line.step("A")).toMatchObject({ state: "paused", resumesAt: HOUR, error: text });
    line.wait(HOUR);
    expect(line.step("A").state).toBe("paused");
    line.wait(HOUR + MINUTE);
    expect(line.resumed).toEqual(["A"]);
    expect(line.step("A")).toMatchObject({ id, sessionId, state: "working", resumesAt: null, error: null });
    line.ends("A");
    expect(line.working).toEqual(["B"]);
    expect(line.times("A")).toBe(1);
  });

  it("holds the agents that did not start, and lets the ones at work finish", () => {
    const line = running("P>A P>B A>A2 B>B2");
    line.ends("P");
    line.see("A", hits(HOUR), null);
    line.ends("B");
    expect(line.step("B2").state).toBe("ready");
    expect(line.working).toEqual([]);
    line.wait(HOUR + MINUTE);
    expect(line.working).toEqual(["A", "B2"]);
  });

  it("goes on with all that it stopped, and only those", () => {
    const line = running("P>A P>B P>C A>J B>J C>J");
    line.ends("P");
    line.see("A", hits(HOUR), null);
    line.see("B", hits(HOUR), null);
    line.see("C", {}, { text: "The API is overloaded" });
    line.wait(HOUR + MINUTE);
    expect(line.resumed).toEqual(["A", "B"]);
    line.wait(9 * HOUR);
    expect(line.step("C")).toMatchObject({ state: "failed", error: "The API is overloaded" });
    expect(line.resumed).toEqual(["A", "B"]);
  });

  it("waits for the person when it does not say when it ends", () => {
    for (const state of ["finished", "question"] as const) {
      const line = running("A>B");
      line.see("A", { state }, { text });
      line.wait(9 * HOUR);
      expect(line.step("A").state).toBe(state === "finished" ? "failed" : "working");
      expect(line.resumed).toEqual([]);
    }
  });

  it("goes on at once if it ended while Chiyo was closed", () => {
    const line = running("A>B");
    line.see("A", hits(HOUR), null);
    line.change(reopened);
    line.wait(5 * HOUR);
    expect(line.resumed).toEqual(["A"]);

    const unseen = running("A>B");
    unseen.wait(5 * HOUR);
    unseen.see("A", hits(HOUR), null);
    expect(unseen.resumed).toEqual(["A"]);
  });

  it("pauses again at a second limit, and does not mistake the first one for it", () => {
    const line = running("A>B");
    line.see("A", hits(HOUR), null);
    line.wait(HOUR + MINUTE);
    line.see("A", hits(HOUR), null);
    expect(line.resumed).toEqual(["A"]);
    line.see("A", hits(6 * HOUR), null);
    expect(line.step("A")).toMatchObject({ state: "paused", resumesAt: 6 * HOUR });
    line.wait(6 * HOUR + MINUTE);
    expect(line.resumed).toEqual(["A", "A"]);
  });

  it("does not go on twice if the session did it by itself, or the person did", () => {
    const line = running("A>B");
    line.see("A", hits(HOUR), null);
    line.wait(HOUR);
    line.see("A", { state: "working" }, null);
    expect(line.step("A")).toMatchObject({ state: "working", resumesAt: null });
    line.wait(2 * HOUR);
    expect(line.resumed).toEqual([]);
  });

  it("trying again does not wait for it, and leaves the others paused", () => {
    const line = running("A>dock B>dock");
    line.see("A", hits(HOUR), null);
    line.see("B", hits(HOUR), null);
    line.decide("A", { kind: "retry" });
    expect(line.working).toEqual(["A"]);
    expect(line.step("B").state).toBe("paused");
    line.ends("A");
    line.decide("B", { kind: "pass", outcome: null });
    expect(line.run.endedAt).not.toBeNull();
  });

  it("stops for good when the person stops the run", () => {
    const line = running("A>B");
    line.see("A", hits(HOUR), null);
    line.change((run) => stopped(run, line.now));
    line.wait(2 * HOUR);
    expect(line.resumed).toEqual([]);
  });

  it("says why it could not go on, and does not insist", () => {
    const line = running("A>B");
    line.see("A", hits(HOUR), null);
    line.change((run) => advance(run, [], HOUR + MINUTE));
    line.change((run) => notStarted(run, line.step("A"), "It is open elsewhere"));
    line.wait(2 * HOUR);
    line.see("A", hits(HOUR), null);
    expect(line.step("A")).toMatchObject({ state: "failed", error: "It is open elsewhere" });
  });
});

describe("what is not a result", () => {
  it.each(["question", "permission", "working"] as const)("a session in %s", (state) => {
    const line = running("A>B");
    line.see("A", { state }, { text: "Almost", endsTurn: true });
    expect(line.working).toEqual(["A"]);
  });

  it("a session that went quiet, until it works again", () => {
    const line = running("A>B");
    line.see("A", { state: "stalled" }, null);
    expect(line.step("A")).toMatchObject({ state: "failed", error: "It went quiet before finishing." });
    line.see("A", { state: "working" }, null);
    expect(line.step("A")).toMatchObject({ state: "working", error: null });
    line.ends("A");
    expect(line.working).toEqual(["B"]);
  });

  it.each([
    [null, "It ended without an answer."],
    [{ from: "person", text: "Do A." }, "It ended without an answer."],
    [{ from: "action", text: "Bash: ls" }, "It ended without an answer."],
    [{ from: "agent", text: "Let me look" }, "Let me look"],
  ] as const)("an ending with %j, once it had time to reach the file", (last, error) => {
    const line = running("A>B");
    line.see("A", { lastActivity: 2 * MINUTE }, last);
    expect(line.working).toEqual(["A"]);
    line.see("A", { lastActivity: MINUTE }, last);
    expect(line.step("A")).toMatchObject({ state: "failed", error });
  });

  it("a session that is not there, once it had time to appear", () => {
    const line = running("A>B");
    line.see("A", null, null);
    expect(line.working).toEqual(["A"]);
    line.see("A", null, null);
    expect(line.step("A")).toMatchObject({ state: "failed", error: "Its session was not found." });
    line.ends("A");
    expect(line.working).toEqual(["B"]);
  });

  it("another session, or one seen before a retry", () => {
    const line = running("A>B", { A: { needsApproval: true } });
    line.ends("A", "Old", { id: "other" });
    expect(line.step("A").result).toBeNull();
  });
});

describe("opening Chiyo again", () => {
  it("does not start again what was starting", () => {
    const run = newRun({ id: "run", path: PROJECT }, "Task", drawn("A>B"), undefined, 0);
    expect(run.steps).toMatchObject([{ state: "starting" }]);
    const [step] = reopened(run).steps;
    expect(step).toMatchObject({ state: "failed", sessionId: null });
    expect(step?.error).toContain("may be running");
  });

  it("leaves any other state as it was", () => {
    const line = running("P>A P>B P>C P>D A>J B-x>J C>J D>J", { A: { needsApproval: true } });
    line.ends("P");
    line.ends("A");
    line.ends("B", "No outcome");
    line.see("C", {}, null);
    line.ends("D");
    const states = line.run.steps.map(({ state }) => state);
    expect(states).toEqual(["done", "approval", "choice", "failed", "done", "ready"]);
    expect(reopened(line.run)).toEqual(line.run);
    line.decide("A", { kind: "pass", outcome: null });
    line.decide("B", { kind: "pass", outcome: "x" });
    line.decide("C", { kind: "retry" });
    line.ends("C");
    expect(line.working).toEqual(["J"]);
  });

  it("catches up with what ended meanwhile", () => {
    const line = running("A>B");
    line.change(reopened);
    line.ends("A");
    expect(line.working).toEqual(["B"]);
  });
});

describe("where each agent works", () => {
  it("goes on in the folder of the work, when it came from one agent to one agent", () => {
    const line = running("Plan>Build Build>Review Review-changes>Build");
    line.ends("Plan", "The plan", { cwd: PROJECT });
    expect(line.step("Build").cwd).toBeNull();
    line.ends("Build");
    expect(line.step("Review").cwd).toBe("/worktrees/Build");
    line.ends("Review", "Outcome: changes", { cwd: "/worktrees/Build" });
    expect(line.step("Build").cwd).toBe("/worktrees/Build");
  });

  it("two agents never get the same folder", () => {
    const line = running("P>A P>B A>Join B>Join");
    line.ends("P");
    expect([line.step("A").cwd, line.step("B").cwd]).toEqual([null, null]);
    line.ends("A");
    line.ends("B");
    expect(line.step("Join").cwd).toBeNull();
  });
});

it("a stopped run does not move", () => {
  const line = running("A>B", { A: { needsApproval: true } });
  line.ends("A");
  line.change((run) => stopped(run, line.now));
  expect(line.run).toMatchObject({ stopped: true, endedAt: line.now });
  expect(() => line.decide("A", { kind: "pass", outcome: null })).toThrow("no longer waiting");
});

it("says why a session did not start, and can try again", () => {
  const line = running("A>B");
  line.change((run) => notStarted(run, line.step("A"), "Not trusted"));
  expect(line.step("A")).toMatchObject({ state: "failed", error: "Not trusted" });
  line.decide("A", { kind: "retry" });
  expect(line.working).toEqual(["A"]);
});

describe("the ceiling of the whole run", () => {
  /** Two lines side by side, in the order that the steps start. */
  const drawing = Array.from({ length: 11 }, (_, n) => `A${n}>A${n + 1} B${n}>B${n + 1}`).join(" ") + " C";
  const asking = (run: Run) => run.steps.filter(({ state }) => state === "failed");
  /** The last two that can start are at work. */
  const atCeiling = () => {
    const line = running(drawing);
    for (let n = 0; n < MAX_STEPS / 2 - 1; n++) {
      line.ends(`A${n}`);
      line.ends(`B${n}`);
    }
    return line;
  };

  it("asks once with two agents at work, and lets them finish", () => {
    const line = atCeiling();
    expect(line.working).toEqual(["A9", "B9"]);
    expect(line.run.steps).toHaveLength(MAX_STEPS);
    expect(asking(line.run)).toEqual([]);
    line.ends("A9");
    expect(line.working).toEqual(["B9"]);
    expect(line.step("A10")).toMatchObject({ state: "failed", startedAt: null, sessionId: null });
    expect(line.step("A10").error).toContain("already worked 20 times");
    line.ends("B9");
    expect(line.step("B9").state).toBe("done");
    expect(line.step("B10").state).toBe("ready");
    line.wait(line.now + 9 * MINUTE);
    line.change(reopened);
    expect(line.working).toEqual([]);
    expect(asking(line.run)).toHaveLength(1);
    expect(line.run.endedAt).toBeNull();
  });

  it.each([
    ["trying it", { kind: "retry" }, ["A10", "B10"]],
    ["going on without it", { kind: "pass", outcome: null }, ["B10"]],
  ] as const)("%s lets all the others go on, until it gets to the next one", (_, decision, working) => {
    const line = atCeiling();
    line.ends("A9");
    line.ends("B9");
    line.decide("A10", decision);
    expect(line.working).toEqual(working);
    expect(line.run.ceiling).toBe(2 * MAX_STEPS);
  });

  it("asks again 20 steps later", () => {
    const line = running(drawing);
    line.change((run) => ({ ...run, steps: [...run.steps, ...pastSteps(run, MAX_STEPS - 2)] }));
    line.ends("A0");
    expect(asking(line.run)).toHaveLength(1);
    line.decide("A1", { kind: "retry" });
    line.change((run) => ({ ...run, steps: [...run.steps, ...pastSteps(run, MAX_STEPS - 1)] }));
    line.ends("A1");
    expect(line.step("A2")).toMatchObject({ state: "failed", atCeiling: true });
    expect(line.step("A2").error).toContain("already worked 40 times");
  });

  it.each([
    ["failed", 1],
    ["already worked 3 times", null],
  ])("does not hold one that %s and the person has try again, nor free the others", (_, startedAt) => {
    const line = atCeiling();
    line.ends("A9");
    line.ends("B9");
    line.change((run) => {
      const [first, ...others] = run.steps;
      const failed: Step = { ...first!, id: "failed", agentId: "C", state: "failed", startedAt };
      // As many as before.
      return { ...run, steps: [...(startedAt === null ? run.steps : others), failed] };
    });
    line.decide("C", { kind: "retry" });
    expect(line.working).toEqual(["C"]);
    line.ends("C");
    expect(line.working).toEqual([]);
    expect(line.step("B10").state).toBe("ready");
  });

  it("going on after a usage limit is not one more step, and a pause comes before it", () => {
    const line = atCeiling();
    const text = "Limit";
    const endsAt = line.now + 30 * MINUTE;
    line.see("A9", { state: "question", limit: { text, endsAt } }, null);
    line.ends("B9");
    expect(line.step("B10").state).toBe("ready");
    line.wait(endsAt + MINUTE);
    expect(line.resumed).toEqual(["A9"]);
    expect(line.working).toEqual(["A9"]);
    expect(line.step("B10").error).toContain("already worked 20 times");
  });
});

/** Steps that already ended, as if the run had gone on for long. */
const pastSteps = (run: Run, count: number): Step[] =>
  Array.from({ length: count }, (_, index) => ({
    ...run.steps[0]!,
    id: `past-${run.steps.length + index}`,
    agentId: "B0",
    state: "done",
  }));

describe("what a step spent", () => {
  const approving = () => running("A>B", { A: { needsApproval: true } });

  it("counts until the result that moved on", () => {
    const line = approving();
    line.ends("A", "First try", {}, 1_000);
    expect(line.step("A").tokens).toBe(1_000);
    line.see("A", { state: "working" }, null);
    expect(line.step("A").tokens).toBeUndefined();
    line.ends("A", "Second try", {}, 1_500);
    line.decide("A", { kind: "pass", outcome: null });
    line.ends("B", "Done", {}, 200);
    expect(line.step("A").tokens).toBe(1_500);
    expect(spentIn(line.run)).toEqual({ tokens: 1_700, isAll: true });
  });

  it("includes what was tried before, and is not known if that is not", () => {
    for (const [first, all] of [[1_000, 1_300], [undefined, undefined]]) {
      const line = approving();
      line.ends("A", "First try", {}, first);
      line.decide("A", { kind: "retry" });
      line.change((run) => notStarted(run, line.step("A"), "Not trusted"));
      line.change((run) => ({
        ...run,
        steps: run.steps.map((step) => ({ ...step, startedAt: null })),
      }));
      line.decide("A", { kind: "retry" });
      line.ends("A", "Second try", {}, 300);
      expect(line.step("A").tokens).toBe(all);
    }
  });
});

describe("whose work another agent took over", () => {
  const over = ({ run }: { run: Run }) => handedOver(run).map(({ id }) => id.replace("run-", ""));

  it("is each one before the last, in every turn of a loop", () => {
    const line = running("Plan>Build Build>Review Review-changes>Build Review-approved>dock");
    expect(over(line)).toEqual([]);
    line.ends("Plan");
    line.ends("Build");
    expect(over(line)).toEqual(["1", "2"]);
    line.ends("Review", "Outcome: changes");
    line.ends("Build");
    line.ends("Review", "Outcome: approved");
    expect(line.run.endedAt).not.toBeNull();
    // Not the last review. The first one is over, although the same agent worked again.
    expect(over(line)).toEqual(["1", "2", "3", "4"]);
  });

  it("is not one whose result went nowhere else, even in the middle of the run", () => {
    const line = running("P>A P>B A>dock B>C");
    line.ends("P");
    line.ends("A");
    line.ends("B");
    expect(over(line)).toEqual([line.step("P").id, line.step("B").id].map((id) => id.slice(4)));
  });

  it("is not one that waits for the person, nor one that did not answer", () => {
    const line = running("P>A P>B P>C P>D A>J B-x>J C>J D>J", { A: { needsApproval: true } });
    line.ends("P");
    line.ends("A");
    line.ends("B", "No outcome");
    line.see("C", {}, null);
    line.see("D", { state: "question", limit: { text: "Limit", endsAt: line.now * 99 } }, null);
    expect(line.run.steps.slice(1, 5).map(({ state }) => state)).toEqual([
      "approval",
      "choice",
      "failed",
      "paused",
    ]);
    expect(over(line)).toEqual(["1"]);
    line.decide("A", { kind: "pass", outcome: null });
    line.decide("B", { kind: "pass", outcome: "x" });
    line.decide("C", { kind: "pass", outcome: null });
    line.decide("D", { kind: "pass", outcome: null });
    expect(line.working).toEqual(["J"]);
    // The run went on without C and D, which had no result to take.
    expect(over(line)).toEqual(["1", "2", "3"]);
  });

  it("is not one whose result still waits for an agent to start with it", () => {
    const line = running("A>C B>C");
    line.ends("A");
    expect(over(line)).toEqual([]);
    line.change((run) => stopped(run, line.now));
    expect(over(line)).toEqual([]);

    const next = running("A>B");
    next.ends("A");
    next.change((run) => notStarted(run, { ...next.step("B"), sessionId: null }, "Not trusted"));
    expect(over(next)).toEqual([]);
  });
});
