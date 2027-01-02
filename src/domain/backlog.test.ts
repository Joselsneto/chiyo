import { expect, it } from "vitest";
import { withBacklogOff, withTask } from "./backlog";
import { EMPTY_RECORD, parseFactory } from "./factory";

it("reads records saved before the backlog existed, and refuses one it cannot tell", () => {
  const record = withTask(EMPTY_RECORD, "one", "Level one");
  expect(parseFactory(EMPTY_RECORD)).toEqual(EMPTY_RECORD);
  expect(parseFactory(record)).toEqual(record);
  for (const tasks of [null, [null], [{ id: "one" }]]) {
    expect(() => parseFactory({ ...record, backlog: { tasks, on: true } })).toThrow();
  }
});

it("changes nothing when it turns off what was not on", () => {
  expect(withBacklogOff(EMPTY_RECORD)).toBe(EMPTY_RECORD);
});
