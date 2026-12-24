import { createDb } from "@/db/client";
import { AppError, ValidationFailed } from "@/domain/errors";
import { env } from "@/lib/env";
import { createUser } from "@/services/users";
import { ask } from "./prompt";

const terminal = { input: process.stdin, output: process.stdout };

async function askForPassword(): Promise<string> {
  const password = await ask("Password (hidden, at least 12 characters): ", { ...terminal, isHidden: true });
  const repeated = await ask("Repeat the password: ", { ...terminal, isHidden: true });
  if (password !== repeated) throw new ValidationFailed({ password: "The two passwords are different." });
  return password;
}

async function main(): Promise<void> {
  if (!process.stdin.isTTY) throw new AppError("Run this command in a terminal. It asks for a password.");
  const { db, pool } = createDb(env().DATABASE_URL);
  try {
    const email = await ask("Email: ", terminal);
    const name = await ask("Name: ", terminal);
    const password = await askForPassword();
    await createUser(db, null, { email, name, password, role: "admin" });
    console.log(`Admin ${email} was created.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof ValidationFailed) console.error(Object.values(error.fields).join("\n"));
  else if (error instanceof AppError) console.error(error.message);
  else console.error("The admin could not be created:", (error as { code?: string }).code ?? "unexpected error");
  process.exitCode = 1;
});
