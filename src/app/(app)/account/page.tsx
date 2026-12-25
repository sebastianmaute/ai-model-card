import type { Metadata } from "next";
import { requireActor } from "@/lib/actor";
import { ROLE_LABELS } from "@/lib/labels";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const actor = await requireActor();
  return (
    <div className="flex max-w-md flex-col gap-6">
      <h1 className="text-2xl font-semibold">Account</h1>
      <p>Your role: {ROLE_LABELS[actor.role]}</p>
      <section className="flex flex-col gap-4" aria-labelledby="password-heading">
        <h2 id="password-heading" className="text-lg font-semibold">
          Change password
        </h2>
        <p className="text-sm text-muted-foreground">This signs you out everywhere.</p>
        <PasswordForm />
      </section>
    </div>
  );
}
