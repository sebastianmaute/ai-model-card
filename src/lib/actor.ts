import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Actor, Role } from "@/domain/lifecycle";
import { logError } from "@/lib/action-result";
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

/** Every page, server action and route handler calls this itself. */
export async function requireActor(): Promise<Actor> {
  const actor = await getActor(await headers());
  if (actor === null) redirect("/login");
  return actor;
}
