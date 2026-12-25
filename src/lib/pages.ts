import { notFound } from "next/navigation";
import { NotFound, PermissionDenied } from "@/domain/errors";

/** Shows the not-found page for anything that does not exist or that the user may not see. */
export async function orNotFound<T>(loading: Promise<T>): Promise<T> {
  try {
    return await loading;
  } catch (error) {
    if (error instanceof NotFound || error instanceof PermissionDenied) notFound();
    throw error;
  }
}
