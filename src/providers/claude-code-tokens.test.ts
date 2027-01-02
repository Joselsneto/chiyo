import { expect, it, vi } from "vitest";
import { readTokens } from ".";
import type { Picked } from "./shared";

/** As `fields.rs` does. */
const pick = (lines: object[], { marks, fields }: Picked) =>
  lines
    .filter((line) => marks.some((mark) => JSON.stringify(line).includes(mark)))
    .map((line) =>
      fields.map((field) =>
        field
          .split("/")
          .slice(1)
          .reduce<any>((value, key) => value?.[key] ?? null, line),
      ),
    );

const tokensOf = (...lines: object[]) =>
  readTokens({ format: "claude-code", file: "s" }, async (_, picked) => pick(lines, picked));

const usage = (input: number, created: number, output: number) => ({
  input_tokens: input,
  cache_creation_input_tokens: created,
  cache_read_input_tokens: 900_000,
  output_tokens: output,
});
const said = (id: string, spent: object, stop_reason: string | null = "tool_use") => ({
  type: "assistant",
  message: { id, stop_reason, usage: spent },
});
const asks = { type: "attachment", attachment: { type: "model_call", sent: { model: "opus" } } };
const summed = (stop_reason: string | null = "end_turn") => ({
  type: "attachment",
  attachment: {
    type: "model_call",
    came: { requestId: "r1", stop_reason, usage: usage(7, 0, 3) },
  },
});
const summary = { type: "system", subtype: "compact_boundary" };

it("counts each message once, without what came from the cache", async () => {
  const [first, second] = [said("a", usage(1, 20, 300)), said("b", usage(4, 50, 600))];
  expect(await tokensOf(first, first, second, first, second)).toBe(975);
});

it("uses the final count of a message that was written while it arrived", async () => {
  const early = said("a", usage(1, 0, 2), null);
  const final = said("a", usage(1, 0, 90));
  expect(await tokensOf(early, final)).toBe(91);
  expect(await tokensOf(final, early)).toBe(91);
  expect(await tokensOf(said("b", usage(1, 0, 90)), early)).toBeNull();
});

it("counts the summary of a long conversation, and does not guess it", async () => {
  const message = said("a", usage(1, 0, 90));
  expect(await tokensOf(message, asks, summed(), summary)).toBe(101);
  expect(await tokensOf(message, summary)).toBeNull();
  expect(await tokensOf(message, asks)).toBeNull();
  expect(await tokensOf(message, asks, summed(null))).toBeNull();
});

it("leaves out what a tool repeats about its subagent, whose own file counts", async () => {
  const result = { type: "user", message: { role: "user" }, toolUseResult: { usage: usage(1, 2, 3) } };
  expect(await tokensOf(said("a", usage(1, 0, 90)), result)).toBe(91);
});

it("says nothing without numbers, or with one that it does not understand", async () => {
  expect(await tokensOf({ type: "user", message: { content: "Hi" } })).toBeNull();
  expect(await tokensOf(said("a", { input_tokens: 5 }))).toBeNull();
});

it("does not read the files of a provider without numbers", async () => {
  const readFields = vi.fn();
  expect(await readTokens({ format: "codex", file: "s" }, readFields)).toBeNull();
  expect(readFields).not.toHaveBeenCalled();
});
