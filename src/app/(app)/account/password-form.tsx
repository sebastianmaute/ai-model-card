"use client";

import type { FormEvent } from "react";
import { Field, FormError, useAction } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loadPage } from "@/lib/load-page";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-rules";
import { changeOwnPasswordAction } from "./actions";

export function PasswordForm() {
  const { run, isPending, failure, setFailure, fields } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const [current, next, repeated] = ["current", "next", "repeated"].map((name) => String(form.get(name)));
    if (next !== repeated) {
      const fields = { repeated: "The two passwords are different." };
      setFailure({ ok: false, message: "Please check the marked fields.", fields });
      return;
    }
    run(
      () => changeOwnPasswordAction(current, next),
      () => loadPage("/login?notice=password-changed"),
    );
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-4">
      <FormError failure={failure} />
      <Field label="Current password" error={fields.currentPassword}>
        {(control) => (
          <Input {...control} name="current" type="password" autoComplete="current-password" className="bg-card" />
        )}
      </Field>
      <Field label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`} error={fields.newPassword}>
        {(control) => (
          <Input {...control} name="next" type="password" autoComplete="new-password" className="bg-card" />
        )}
      </Field>
      <Field label="Repeat new password" error={fields.repeated}>
        {(control) => (
          <Input {...control} name="repeated" type="password" autoComplete="new-password" className="bg-card" />
        )}
      </Field>
      <Button type="submit" disabled={isPending} className="self-start">
        Change password
      </Button>
    </form>
  );
}
