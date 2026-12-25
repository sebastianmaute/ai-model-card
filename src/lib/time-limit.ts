import vm from "node:vm";

const call = new vm.Script("run()");

const isTimeout = (error: unknown): boolean =>
  // Not an `Error` of this context.
  typeof error === "object" && error !== null && "code" in error && error.code === "ERR_SCRIPT_EXECUTION_TIMEOUT";

/**
 * Runs a calculation, and stops it after some time, or null. Without this, nobody else gets an answer until it ends.
 * Only for functions that change nothing outside, because they can stop at any point.
 */
export function withinTime<T>(milliseconds: number, run: () => T): T | null {
  try {
    return call.runInContext(vm.createContext({ run }), { timeout: milliseconds }) as T;
  } catch (error) {
    if (isTimeout(error)) return null;
    throw error;
  }
}
