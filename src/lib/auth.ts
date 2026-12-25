import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { accounts, rateLimits, sessions, users, verifications } from "@/db/auth-schema";
import { getDb, type Db } from "@/db/client";
import { logError } from "@/lib/action-result";
import { env, type Env } from "@/lib/env";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-rules";

const SESSION_SECONDS = 12 * 60 * 60;
const SIGN_IN_PATH = "/api/auth/sign-in/email";
// Better Auth has more endpoints, such as changing one's own profile. They
// would bypass our rules and history, so only these two are passed on.
const ALLOWED_PATHS: ReadonlySet<string> = new Set([SIGN_IN_PATH, "/api/auth/sign-out"]);

/**
 * Do not add Better Auth's admin plugin: it lets an admin act as another user,
 * and so approve their own work.
 */
export function createAuth(db: Db, settings: Env) {
  return betterAuth({
    baseURL: settings.BETTER_AUTH_URL,
    secret: settings.BETTER_AUTH_SECRET,
    telemetry: { enabled: false },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        rateLimit: rateLimits,
      },
    }),
    advanced: {
      database: { generateId: "uuid" },
      ipAddress: { trustedProxies: [...settings.TRUSTED_PROXIES] },
    },
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: MIN_PASSWORD_LENGTH },
    session: { expiresIn: SESSION_SECONDS, disableSessionRefresh: true },
    user: {
      additionalFields: {
        role: { type: "string", required: true, input: false },
        isActive: { type: "boolean", required: true, input: false },
      },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      customRules: { "/sign-in/email": { window: 60, max: 10 } },
    },
    // Unexpected errors go to `handleAuthRequest`. Other messages are logged
    // without their details, which can contain email addresses.
    onAPIError: { throw: true },
    logger: { level: "warn", log: (_level, message) => console.warn(message.split("\n")[0]) },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            const [user] = await db
              .select({ isActive: users.isActive })
              .from(users)
              .where(eq(users.id, session.userId));
            if (!user?.isActive) return false;
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

let shared: Auth | undefined;

export function getAuth(): Auth {
  shared ??= createAuth(getDb(), env());
  return shared;
}

/** Answers sign-in and sign-out requests, and nothing else. */
export async function handleAuthRequest(request: Request, auth: Auth = getAuth()): Promise<Response> {
  const isAllowed = request.method === "POST" && ALLOWED_PATHS.has(new URL(request.url).pathname);
  if (!isAllowed) return new Response(null, { status: 404 });
  try {
    return await auth.handler(request);
  } catch (error) {
    logError(error);
    return new Response(null, { status: 500 });
  }
}
