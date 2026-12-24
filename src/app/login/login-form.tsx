"use client";

import { useState, type FormEvent } from "react";
import { Field, FormError } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { loadPage } from "@/lib/load-page";

const UNREACHABLE = "The server could not be reached. Please try again.";

function messageFor(status: number): string {
  if (status === 429) return "Too many attempts. Please wait a minute and try again.";
  // The same text for an unknown email, a wrong password and a deactivated account.
  if (status >= 400 && status < 500) return "Email or password is incorrect.";
  return "Something went wrong. Please try again.";
}

export function LoginForm() {
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setIsPending(true);
    // Through the browser, because calls made on the server would skip the login limit.
    const credentials = { email: String(form.get("email")).trim(), password: String(form.get("password")) };
    try {
      const { error } = await authClient.signIn.email(credentials);
      if (!error) return loadPage("/");
      setMessage(messageFor(error.status));
    } catch {
      setMessage(UNREACHABLE);
    }
    setIsPending(false);
  }

  return (
    // `post` keeps the password out of the address if the form is sent before the script has loaded.
    <form method="post" onSubmit={signIn} noValidate className="flex flex-col gap-4">
      <FormError failure={message ? { ok: false, message } : null} />
      <Field label="Email">
        {(control) => <Input {...control} name="email" type="email" autoComplete="username" className="bg-card" />}
      </Field>
      <Field label="Password">
        {(control) => (
          <Input {...control} name="password" type="password" autoComplete="current-password" className="bg-card" />
        )}
      </Field>
      <Button type="submit" disabled={isPending}>
        Sign in
      </Button>
    </form>
  );
}
