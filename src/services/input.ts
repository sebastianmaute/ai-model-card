import { z } from "zod";
import { NotFound, ValidationFailed } from "@/domain/errors";
import { visibleName } from "@/domain/plain-text";

/** Checks input from outside, and reports the first problem of each field. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => [issue.path.join("."), issue.message] as const);
  // Later entries win, so the reversed list keeps the first problem.
  throw new ValidationFailed(Object.fromEntries(problems.toReversed()));
}

/** A malformed id cannot exist, so it is treated like an unknown one. */
export function parseId(id: string): string {
  if (!z.guid().safeParse(id).success) throw new NotFound();
  return id;
}

const UNIQUE_VIOLATION = "23505";

/** The name of the unique rule that an error is about, if any. */
export function violatedUniqueRule(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown } | undefined)?.cause ?? error;
  const { code, constraint } = (cause ?? {}) as { code?: string; constraint?: string };
  return code === UNIQUE_VIOLATION ? constraint : undefined;
}

/** Text without null characters and half emoji, which PostgreSQL cannot store as they are. */
export const text = (maxLength: number) =>
  z
    .string()
    .overwrite((value) => value.replaceAll("\u0000", "").toWellFormed())
    .max(maxLength, `Use at most ${maxLength} characters.`);

/** One line, for names. Characters that hide or reverse text could make one name look like another. */
export const line = (maxLength: number) =>
  z.string().overwrite(visibleName).trim().max(maxLength, `Use at most ${maxLength} characters.`);
