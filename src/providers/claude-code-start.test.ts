import { expect, it } from "vitest";
import type { Chosen } from "../domain/types";
import { checkChosen, parseChosen } from ".";

it("accepts no choice, one or both", () => {
  const all: Chosen[] = [{}, { model: "sonnet" }, { effort: "low" }, { model: "opus", effort: "max" }];
  for (const chosen of all) {
    expect(checkChosen(chosen)).toEqual(chosen);
    expect(parseChosen(JSON.stringify(chosen))).toEqual(chosen);
  }
});

it("refuses an unknown option", () => {
  const all: Chosen[] = [
    { model: "--dangerously-skip-permissions" },
    { model: "low" },
    { effort: "" },
    { "permission-mode": "bypassPermissions" },
  ];
  for (const chosen of all) {
    expect(() => checkChosen(chosen)).toThrow("Nothing was sent.");
    expect(parseChosen(JSON.stringify(chosen))).toEqual({});
  }
});

it("starts from the defaults when the last choice is missing or broken", () => {
  for (const text of [null, "null", "{", '"text"']) expect(parseChosen(text)).toEqual({});
});
