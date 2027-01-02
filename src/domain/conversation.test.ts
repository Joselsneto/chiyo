import { expect, it } from "vitest";
import { groupActions, join } from "./conversation";
import type { Message, Stretch } from "./types";

const message = (id: string, from: Message["from"] = "agent"): Message => ({ id, from, text: id });
const stretch = (start: number, end: number, ...ids: string[]): Stretch => ({
  start,
  end,
  messages: ids.map((id) => message(id)),
});

it("adds what came after and what came before", () => {
  const shown = stretch(10, 20, "b");
  expect(join(null, shown)).toEqual(shown);
  expect(join(shown, stretch(20, 30, "c"))).toEqual(stretch(10, 30, "b", "c"));
  expect(join(shown, stretch(0, 10, "a"))).toEqual(stretch(0, 20, "a", "b"));
  expect(join(shown, stretch(20, 20))).toEqual(shown);
});

it("starts over when there is a gap, instead of hiding it", () => {
  expect(join(stretch(10, 20, "b"), stretch(50, 60, "z"))).toEqual(stretch(50, 60, "z"));
});

it("groups only the actions in a row", () => {
  const messages = [
    message("1", "action"),
    message("2", "action"),
    message("3"),
    message("4"),
    message("5", "action"),
  ];
  expect(groupActions(messages).map((group) => group.map(({ id }) => id))).toEqual([
    ["1", "2"],
    ["3"],
    ["4"],
    ["5"],
  ]);
});
