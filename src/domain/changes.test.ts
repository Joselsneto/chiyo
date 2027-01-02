import { describe, expect, it } from "vitest";
import { parseChanges, parsePatch, whatIsMissing, whyNoLines } from "./changes";

const raw = (over: object = {}) => ({
  filename: "src/level.ts",
  previous_filename: null,
  status: "modified",
  additions: 1,
  deletions: 1,
  patch: "@@ -1 +1 @@\n-a\n+b",
  ...over,
});
const totals = (changedFiles: number, additions: number, deletions: number) => ({
  changedFiles,
  additions,
  deletions,
});
const parse = (over: object) => parseChanges(JSON.stringify([raw(over)]), totals(1, 0, 0))[0]!;

/** Each line as it looks on the screen. */
const lines = (patch: string) =>
  parsePatch(patch).map(({ kind, number, text }) => `${kind} ${number ?? "-"} ${text}`);

describe("files", () => {
  it("says what happened to a file, unless it was only edited", () => {
    expect(parse({}).note).toBeNull();
    expect(parse({ status: "added" }).note).toBe("new");
    expect(parse({ status: "removed" }).note).toBe("deleted");
    expect(parse({ status: "renamed", previous_filename: "src/old.ts" })).toMatchObject({
      path: "src/level.ts",
      note: "renamed from src/old.ts",
    });
  });

  it("says why there are no lines", () => {
    expect(whyNoLines(parse({ patch: null, additions: 0, deletions: 0 }))).toContain("image");
    expect(whyNoLines(parse({ patch: null, additions: 9_000, deletions: 0 }))).toContain("too many");
    expect(whyNoLines(parse({ patch: null, additions: 0, deletions: 9_000 }))).toContain("too many");
  });

  it("does not say that a file is the same when GitHub left out what changed in it", () => {
    const zeros = { patch: null, additions: 0, deletions: 0 };
    const json = JSON.stringify([raw(), raw({ patch: null, additions: 50 }), raw(zeros)]);
    const cut = parseChanges(json, totals(3, 51, 900));
    expect(cut.map(({ counts }) => counts)).toEqual([
      { additions: 1, deletions: 1 },
      { additions: 50, deletions: 1 },
      null,
    ]);
    expect(whyNoLines(cut[2]!)).toContain("did not say what changed");

    const whole = parseChanges(json, totals(3, 51, 2));
    expect(whole[2]!.counts).toEqual({ additions: 0, deletions: 0 });
  });
});

describe("what is missing", () => {
  const missing = (files: object[], all: ReturnType<typeof totals>) =>
    whatIsMissing(parseChanges(JSON.stringify(files), all), all);

  it("is nothing when all files and lines came, also with an image", () => {
    const image = raw({ patch: null, additions: 0, deletions: 0 });
    expect(missing([raw(), image], totals(2, 1, 1))).toBeNull();
  });

  it("counts the files, or else the lines that cannot be seen", () => {
    expect(missing([raw()], totals(3, 9, 9))).toBe("2 of the 3 files");
    expect(missing([raw(), raw({ patch: null, additions: 0, deletions: 0 })], totals(2, 1, 9))).toBe(
      "8 of the 10 changed lines",
    );
    expect(missing([raw(), raw({ patch: null, additions: 7, deletions: 0 })], totals(2, 8, 1))).toBe(
      "7 of the 9 changed lines",
    );
  });
});

describe("lines", () => {
  it("numbers them by the file as it is now, and the removed ones as it was", () => {
    const patch = "@@ -10,3 +20,4 @@ function play() {\n same\n-old\n+new\n+newer\n end";
    expect(lines(patch)).toEqual([
      "gap - function play() {",
      "same 20 same",
      "removed 11 old",
      "added 21 new",
      "added 22 newer",
      "same 23 end",
    ]);
  });

  it("starts again at each part, and marks what was left out", () => {
    expect(lines("@@ -1,2 +1 @@\n a\n-b\n@@ -40 +39 @@\n-c\n+d")).toEqual([
      "same 1 a",
      "removed 2 b",
      "gap - ",
      "removed 40 c",
      "added 39 d",
    ]);
  });

  it("understands a new file and a deleted one", () => {
    expect(lines("@@ -0,0 +1,2 @@\n+a\n+")).toEqual(["added 1 a", "added 2 "]);
    expect(lines("@@ -1,2 +0,0 @@\n-a\n-b")).toEqual(["removed 1 a", "removed 2 b"]);
  });

  it("does not count the mark of a missing line break as a line", () => {
    const end = "\\ No newline at end of file";
    expect(lines(`@@ -1,2 +1,2 @@\n a\n-b\n${end}\n+c\n${end}`)).toEqual([
      "same 1 a",
      "removed 2 b",
      "ending - No line break at the end",
      "added 2 c",
      "ending - No line break at the end",
    ]);
  });

  it("does not take a line of the file for a mark of the format", () => {
    expect(lines("@@ -1,3 +1,3 @@\n @@ -9 +9 @@\n--- a\n+++ b\n \\ c")).toEqual([
      "same 1 @@ -9 +9 @@",
      "removed 2 -- a",
      "added 2 ++ b",
      "same 3 \\ c",
    ]);
  });
});
