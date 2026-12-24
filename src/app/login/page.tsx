import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getActor } from "@/lib/actor";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  if (await getActor(await headers())) redirect("/");
  const { notice } = await searchParams;
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-6 px-4 py-10">
      <h1 className="text-2xl font-semibold">Model Card Registry</h1>
      {notice === "password-changed" && (
        <p role="status">Your password was changed. Please sign in again.</p>
      )}
      <LoginForm />
      <p className="text-sm text-muted-foreground">An administrator creates accounts and resets passwords.</p>
    </main>
  );
}
