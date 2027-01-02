import { expect, it } from "vitest";
import { parseTime, timeAgo, timeOfDay } from "./time";

it("tells time the way people do", () => {
  const now = 1_000_000_000_000;
  const minutes = (n: number) => timeAgo(now - n * 60_000, now);
  expect(minutes(0)).toBe("just now");
  expect(minutes(-5)).toBe("just now");
  expect(minutes(59)).toBe("59 min ago");
  expect(minutes(60)).toBe("1 h ago");
  expect(minutes(24 * 60)).toBe("yesterday");
  expect(minutes(3 * 24 * 60)).toBe("3 days ago");
});

it("says the day only when it is not today", () => {
  const now = new Date(2027, 0, 5, 9).getTime();
  expect(timeOfDay(new Date(2027, 0, 5, 14, 5).getTime(), now)).toBe("14:05");
  expect(timeOfDay(new Date(2027, 0, 6, 0, 30).getTime(), now)).toBe("6 Jan, 00:30");
});

it.each<[string, string | null]>([
  ["0745", "07:45"],
  ["745", "07:45"],
  ["07:45", "07:45"],
  [" 7:45 ", "07:45"],
  ["7h45", "07:45"],
  ["07H45", "07:45"],
  ["1830", "18:30"],
  ["000", "00:00"],
  ["23:59", "23:59"],
  ...["", "7", "45", "7h", "7:5", "24:00", "2400", "7:60", "760", "07:45:00", "07450", "-745", "7.45", "7:45 pm", "soon"].map(
    (text): [string, null] => [text, null],
  ),
])("reads the time %j as %s", (text, time) => {
  expect(parseTime(text)).toBe(time);
});
