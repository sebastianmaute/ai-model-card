import { unstable_rethrow } from "next/navigation";
import { AppError, ValidationFailed } from "@/domain/errors";

/** `data` is what the action returns, if anything. */
export type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; message: string; fields?: Record<string, string> };

export const UNEXPECTED_ERROR = "Something went wrong. Please try again.";

type ErrorDetails = { code?: unknown; constraint?: unknown; cause?: unknown };

/** The stack without the message in front of it, which can span several lines. */
function stackFrames(error: Error): string[] {
  const stack = error.stack ?? "";
  const start = stack.indexOf(error.message);
  const afterMessage = start < 0 ? "" : stack.slice(start + error.message.length);
  return afterMessage.split("\n").filter((line) => /^\s+at /.test(line)).map((line) => line.trim());
}

/**
 * Logs where an error happened, but never its message: database errors repeat
 * the query's values, which can be card text or password hashes.
 */
export function logError(error: unknown): void {
  if (!(error instanceof Error)) {
    console.error("Unexpected error", { type: typeof error });
    return;
  }
  const { code, constraint } = ((error as ErrorDetails).cause ?? error) as ErrorDetails;
  console.error("Unexpected error", { name: error.name, code, constraint, stack: stackFrames(error) });
}

/** Runs an action and turns errors into something that can be shown to the user. */
export async function runAction<T>(action: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await action() };
  } catch (error) {
    // Redirects are errors to Next.js, and have to reach it.
    unstable_rethrow(error);
    if (error instanceof ValidationFailed) return { ok: false, message: error.message, fields: { ...error.fields } };
    if (error instanceof AppError) return { ok: false, message: error.message };
    logError(error);
    return { ok: false, message: UNEXPECTED_ERROR };
  }
}
