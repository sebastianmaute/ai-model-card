import { expect, test } from "vitest";
import { withinTime } from "@/lib/time-limit";

test("a result in time is returned, and an error is passed on", () => {
  expect(withinTime(1_000, () => 42)).toBe(42);
  expect(() =>
    withinTime(1_000, () => {
      throw new RangeError("own");
    }),
  ).toThrow(RangeError);
});

test("a calculation without an end is stopped, also if it catches everything", () => {
  const endless = () => {
    for (;;) {
      try {
        for (;;);
      } catch {
        // Goes on.
      }
    }
  };
  expect(withinTime(50, endless)).toBeNull();
  expect(withinTime(1_000, () => "still works")).toBe("still works");
}, 10_000);
