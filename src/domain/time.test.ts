import { expect, it } from "vitest";
import { timeAgo } from "./time";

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
