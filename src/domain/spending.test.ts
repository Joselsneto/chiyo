import { expect, it } from "vitest";
import type { Run, Step } from "./factory";
import { inTokens, spentIn } from "./spending";

const spent = (steps: Partial<Step>[], endedAt: number | null = 9) =>
  spentIn({ steps: steps.map((step) => ({ startedAt: 1, ...step })), endedAt } as Run);

it("sums the steps of a run that ended", () => {
  const steps = [{ tokens: 50_000 }, { tokens: 0 }, { tokens: 34_000 }];
  expect(spent(steps)).toEqual({ tokens: 84_000, isAll: true });
  // An agent that the person left out before it started spent nothing.
  expect(spent([...steps, { startedAt: null }])).toEqual({ tokens: 84_000, isAll: true });
});

it.each([
  ["a step without a number", [{ tokens: 5 }, {}], 9],
  ["a run that is still going", [{ tokens: 5 }, { startedAt: null }], null],
  ["an earlier try that is not known", [{ tokens: 5 }, { startedAt: null, earlierTokens: null }], 9],
])("does not say that it is all with %s", (_, steps, endedAt) => {
  expect(spent(steps, endedAt)).toEqual({ tokens: 5, isAll: false });
});

it("counts an earlier try while the next one works", () => {
  expect(spent([{ earlierTokens: 7 }], null)).toEqual({ tokens: 7, isAll: false });
});

it("has nothing to say about a provider without numbers, or a run of an earlier version", () => {
  expect(spent([{}, {}])).toBeNull();
});

it.each([
  [0, "0 tokens"],
  [999, "999 tokens"],
  [84_999, "84k tokens"],
  [999_999, "999k tokens"],
  [1_290_000, "1.2M tokens"],
])("writes %i in few words, rounded down", (count, text) => {
  expect(inTokens(count)).toBe(text);
});
