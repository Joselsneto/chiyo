import { expect, it } from "vitest";
import { parseLimits } from "./claude-code";

/** As 2.1.358 answers it, without the fields that are not read. */
const answer = (rate_limits: unknown) =>
  `${JSON.stringify({
    type: "control_response",
    response: { subtype: "success", request_id: "limits", response: { rate_limits } },
  })}\n`;
const session = { kind: "session", percent: 3, resets_at: "2027-01-02T21:50:00+00:00", scope: null };
const week = { kind: "weekly_all", percent: 10, resets_at: "2027-01-06T08:00:00+00:00", scope: null };
const fable = { ...week, kind: "weekly_scoped", percent: 0, scope: { model: { display_name: "Fable" } } };

it("says how much is left of each limit, and until when", () => {
  const output = `{"type":"system"}\nnot JSON\n${answer({ limits: [session, week, fable] })}`;
  expect(parseLimits(output)).toEqual([
    { name: "5 hours", percentLeft: 97, renewsAt: Date.UTC(2027, 0, 2, 21, 50) },
    { name: "Week", percentLeft: 90, renewsAt: Date.UTC(2027, 0, 6, 8) },
    { name: "Week, Fable", percentLeft: 100, renewsAt: Date.UTC(2027, 0, 6, 8) },
  ]);
});

it("never has less than nothing left, and can have no time", () => {
  const [limit] = parseLimits(answer({ limits: [{ ...session, percent: 104, resets_at: null }] }));
  expect(limit).toEqual({ name: "5 hours", percentLeft: 0, renewsAt: null });
});

it("says nothing without a plan, or when it does not understand the answer", () => {
  for (const output of ["", "null", answer(null), answer({}), answer({ limits: {} })]) {
    expect(parseLimits(output)).toEqual([]);
  }
  const strange = [null, 5, { ...session, percent: "3" }, { ...week, kind: "new" }, { ...fable, scope: null }];
  expect(parseLimits(answer({ limits: [...strange, week] }))).toHaveLength(1);
});
