import { expect, it } from "vitest";
import { outcomesOf, problemIn, readOutcome, startingAgents } from "./factory";
import { drawn } from "./factory-drawing";

it("says why a factory cannot run", () => {
  expect(problemIn(drawn("A>B B-changes>A B-approved>dock"))).toBeNull();
  expect(problemIn({ agents: [], belts: [] })).toBe("Add an agent first.");
  const { agents, belts } = drawn("A>B");
  const nameless = agents.map((agent) => ({ ...agent, name: " " }));
  expect(problemIn({ agents: nameless, belts })).toContain("name");
  expect(problemIn({ agents: agents.slice(1), belts })).toContain("no longer exists");
  expect(problemIn(drawn("A>A"))).toContain("back to the agent it came from");
  expect(problemIn(drawn("A-Changes>B A-changes>B"))).toContain("the same");
  expect(problemIn(drawn("A-!>B"))).toContain("say which");
});

it("starts at the agents without an incoming belt, if they are connected", () => {
  const starts = (drawing: string) => startingAgents(drawn(drawing)).map(({ id }) => id);
  expect(starts("A>C B>C")).toEqual(["A", "B"]);
  expect(starts("A>B B>A")).toEqual([]);
  expect(starts("A>B Alone")).toEqual(["A"]);
  expect(starts("A B")).toEqual(["A", "B"]);
  expect(starts("A>dock")).toEqual(["A"]);
});

it("offers a way out only to who would have none", () => {
  const outcomes = (drawing: string) => outcomesOf(drawn(drawing), "A");
  expect(outcomes("A>B")).toEqual([]);
  expect(outcomes("A-changes>B")).toEqual(["changes", "done"]);
  expect(outcomes("A-changes>B A-Changes>C A>C")).toEqual(["changes", "done"]);
  expect(outcomes("A-done>B")).toEqual(["done", "none"]);
  expect(outcomes("A-changes>B A-approved>dock")).toEqual(["changes", "approved"]);
});

it.each([
  ["All good.\n\nOutcome: approved", "approved"],
  ["**Outcome:** `Approved`.", "approved"],
  ["- OUTCOME: **approved**\n", "approved"],
  ["Outcome: changes\nI looked again.\nOutcome: approved", "approved"],
  ["Outcome: aprovação", "aprovação"],
  ["Outcome: approved, after one fix", null],
  ["Outcome: approved\nOutcome: maybe", null],
  ["I would say approved", null],
  ["The outcome of this: approved", null],
  ["Outcome:", null],
  ["", null],
])("reads the outcome of %j as %s", (text, outcome) => {
  expect(readOutcome(text, ["changes", "approved", "aprovação"])).toBe(outcome);
});
