import { afterEach, beforeEach, vi } from "vitest";
import { parseClockOffsetDays, registerClockOffset } from "./tests/clock-offset";

const clockOffsetDays = parseClockOffsetDays(process.env.VITEST_CLOCK_OFFSET_DAYS);
if (clockOffsetDays !== null) registerClockOffset(clockOffsetDays, { beforeEach, afterEach }, vi);
