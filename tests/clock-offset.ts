// Copied from AI PM Cockpit 1.23.1, src/test/clock-offset.ts.
//
// Moves every test's clock forward, to find tests that only pass while a
// hardcoded date is still in the future. Off unless `VITEST_CLOCK_OFFSET_DAYS`
// is set, for example: VITEST_CLOCK_OFFSET_DAYS=400 pnpm test:unit
//
// Only `Date` is faked, never the timer functions. `shouldAdvanceTime` keeps the
// faked clock moving, so a test that measures elapsed time still sees it pass.

const DAY_MS = 86_400_000;

/**
 * Parses the offset in whole days. Unset, empty or "0" means off (null).
 * Anything else that is not a whole number throws, so a typo cannot silently
 * run the suite on today's date and report green.
 */
export function parseClockOffsetDays(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  if (!/^-?\d+$/.test(raw.trim())) {
    throw new Error(`VITEST_CLOCK_OFFSET_DAYS must be a whole number of days, got "${raw}"`);
  }
  const days = Number(raw.trim());
  return days === 0 ? null : days;
}

interface ClockHooks {
  beforeEach: (fn: () => void) => void;
  afterEach: (fn: () => void) => void;
}

interface ClockApi {
  useFakeTimers: (config: { toFake: ["Date"]; shouldAdvanceTime: true }) => unknown;
  setSystemTime: (time: number) => unknown;
  useRealTimers: () => unknown;
}

/** Registers the per-test hooks that shift `Date` by `days`. */
export function registerClockOffset(days: number, hooks: ClockHooks, clock: ClockApi): void {
  hooks.beforeEach(() => {
    // Read the real time before faking, then move the fake clock from there.
    const now = Date.now();
    clock.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    clock.setSystemTime(now + days * DAY_MS);
  });
  hooks.afterEach(() => {
    clock.useRealTimers();
  });
}
