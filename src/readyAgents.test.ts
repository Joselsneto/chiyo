import { afterEach, describe, expect, it, vi } from "vitest";
import { demoSessions } from "./demo-factory";
import { outcomesOf, problemIn, reaches, startingAgents } from "./domain/factory";
import { MAX_STEPS, MAX_TIMES } from "./domain/factory-run";
import { keepFactories } from "./factories";
import { startLine } from "./factoryEdits";
import { READY_AGENTS, READY_LINES } from "./readyAgents";

afterEach(() => void vi.useRealTimers());

it("has a different name and text for each ready agent", () => {
  expect(new Set(READY_AGENTS.map(({ name }) => name)).size).toBe(READY_AGENTS.length);
  expect(READY_AGENTS.every(({ instructions }) => instructions.trim().length > 50)).toBe(true);
});

describe.each(READY_LINES)("the line $name", (line) => {
  const factory = startLine(line);
  const { agents, belts } = factory;

  it("can run as it is", () => {
    expect(problemIn(factory)).toBeNull();
    expect(agents.filter(({ instructions }) => !instructions)).toEqual([]);
    expect(new Set(agents.map(({ x, y }) => `${x},${y}`)).size).toBe(agents.length);
  });

  it("gives work to everybody, and each outcome goes somewhere", () => {
    const starts = startingAgents(factory);
    for (const { id } of agents) {
      expect(starts.some((start) => reaches(belts, start.id, id))).toBe(true);
      const carried = belts.filter(({ from }) => from === id).flatMap(({ when }) => when ?? []);
      expect(carried).toEqual(outcomesOf(factory, id));
    }
  });

  it("gets to its end with the sample data", async () => {
    vi.useFakeTimers();
    const path = `/ready/${line.name}`;
    const factories = keepFactories();
    await factories.load(path);
    await factories.control(path).save(factory);
    await factories.control(path).run("Make the clock faster");
    const run = () => factories.control(path).record.runs[0]!;
    for (let refresh = 0; refresh < 40 && run().endedAt === null; refresh++) {
      await vi.advanceTimersByTimeAsync(5_000);
      await factories.move(path, demoSessions.of(path), Date.now());
    }
    expect(run().endedAt).not.toBeNull();
    expect(run().steps.filter(({ state }) => state !== "done")).toEqual([]);
    expect(new Set(run().steps.map(({ agentId }) => agentId)).size).toBe(agents.length);
  });

  it("only asks for outcomes that its belts carry", () => {
    for (const { id, instructions } of agents) {
      const asked = ["approved", "changes"].filter((one) => instructions.includes(`hoose ${one}`));
      expect(outcomesOf(factory, id)).toEqual(expect.arrayContaining(asked));
    }
  });
});

it.each(READY_LINES)("$name ends before the ceiling of a run, however much it repeats", ({ agents }) => {
  expect(agents.length * MAX_TIMES).toBeLessThan(MAX_STEPS);
});
