import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Actor, Role } from "@/domain/lifecycle";
import { SessionEnded } from "@/domain/errors";
import { logError, runAction, type ActionResult } from "@/lib/action-result";
import { getAuth } from "@/lib/auth";

/** The signed-in user, read from the database each time so that changes apply at once. */
export async function getActor(requestHeaders: Headers): Promise<Actor | null> {
  const session = await getAuth()
    .api.getSession({ headers: requestHeaders })
    .catch((error: unknown) => {
      // Next.js would log the original error, which can contain the session token.
      logError(error);
      throw new Error("The session could not be read.");
    });
  if (!session?.user.isActive) return null;
  // The database only accepts known roles.
  return { id: session.user.id, role: session.user.role as Role };
}

/** Every page and route handler calls this itself. */
export async function requireActor(): Promise<Actor> {
  const actor = await getActor(await headers());
  if (actor === null) redirect("/login");
  return actor;
}

/**
 * Every server action runs through this. Without a session it answers with an error,
 * because a redirect to the login page would throw away what the user typed.
 */
export function runAsActor<T>(action: (actor: Actor) => Promise<T>): Promise<ActionResult<T>> {
  return runAction(async () => {
    const actor = await getActor(await headers());
    if (actor === null) throw new SessionEnded();
    return action(actor);
  });
}
