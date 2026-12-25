import { handleAuthRequest, type Auth } from "@/lib/auth";
import type { Role } from "@/domain/lifecycle";
import { createUser } from "@/services/users";
import { db } from "./helpers";

export const PASSWORD = "correct horse battery";
export const NEW_PASSWORD = "another long password";

const BASE = "http://localhost:3000/api/auth";

export async function makeAccount(role: Role, email = `${role}@example.test`): Promise<string> {
  return createUser(db, null, { email, name: `Test ${role}`, password: PASSWORD, role });
}

export function authRequest(
  path: string,
  options: { body?: unknown; headers?: Record<string, string>; method?: string; auth?: Auth } = {},
): Promise<Response> {
  const method = options.method ?? "POST";
  const request = new Request(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://localhost:3000", ...options.headers },
    body: method === "POST" ? JSON.stringify(options.body ?? {}) : undefined,
  });
  return handleAuthRequest(request, options.auth);
}

export const signIn = (email: string, password = PASSWORD, headers: Record<string, string> = {}, auth?: Auth) =>
  authRequest("/sign-in/email", { body: { email, password }, headers, auth });

/** Signs in and returns the headers a browser would send afterwards. */
export async function sessionFor(email: string, password = PASSWORD): Promise<Headers> {
  const response = await signIn(email, password);
  if (response.status !== 200) throw new Error(`sign-in failed with status ${response.status}`);
  const cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  return new Headers({ cookie });
}
