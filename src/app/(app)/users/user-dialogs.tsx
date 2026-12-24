"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Field, FormError, SelectField, useAction } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { Role } from "@/domain/lifecycle";
import type { ActionResult } from "@/lib/action-result";
import { ROLE_LABELS } from "@/lib/labels";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-rules";
import type { UserRow } from "@/services/users";
import { createUserAction, setPasswordAction, updateUserAction } from "./actions";

const PASSWORD_HINT = `At least ${MIN_PASSWORD_LENGTH} characters. Give it to the user in person or by phone.`;
const ACCESS_LABELS = { active: "Active", deactivated: "Deactivated" } as const;

type FormDialogProps = Readonly<{
  trigger: ReactNode;
  title: string;
  description: string;
  submitLabel: string;
  action: (form: FormData) => Promise<ActionResult>;
  children: (fields: Readonly<Record<string, string>>) => ReactNode;
}>;

function DialogForm({ description, submitLabel, action, children, onDone }: FormDialogProps & { onDone: () => void }) {
  const { run, isPending, failure, fields } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    run(() => action(form), onDone);
  }

  return (
    <form method="post" onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogDescription>{description}</DialogDescription>
      <FormError failure={failure} />
      {children(fields)}
      <DialogFooter>
        <Button type="submit" disabled={isPending}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

function FormDialog(props: FormDialogProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>{props.trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
        </DialogHeader>
        <DialogForm {...props} onDone={() => setIsOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

export function AddUserDialog() {
  const [role, setRole] = useState<Role>("viewer");
  return (
    <FormDialog
      trigger={<Button>Add user</Button>}
      title="Add user"
      description="The user can change the password after signing in."
      submitLabel="Create user"
      action={(form) =>
        createUserAction({
          name: String(form.get("name")),
          email: String(form.get("email")),
          password: String(form.get("password")),
          role,
        })
      }
    >
      {(fields) => (
        <>
          <Field label="Name" error={fields.name}>
            {(control) => <Input {...control} name="name" autoComplete="off" />}
          </Field>
          <Field label="Email" error={fields.email}>
            {(control) => <Input {...control} name="email" type="email" autoComplete="off" />}
          </Field>
          <Field label="Password" hint={PASSWORD_HINT} error={fields.password}>
            {(control) => <Input {...control} name="password" type="password" autoComplete="new-password" />}
          </Field>
          <SelectField label="Role" value={role} options={ROLE_LABELS} onChange={setRole} error={fields.role} />
        </>
      )}
    </FormDialog>
  );
}

export function EditUserDialog({ user }: { user: UserRow }) {
  const [role, setRole] = useState<Role>(user.role);
  const [access, setAccess] = useState<keyof typeof ACCESS_LABELS>(user.isActive ? "active" : "deactivated");
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          Edit<span className="sr-only"> {user.name}</span>
        </Button>
      }
      title={`Edit ${user.name}`}
      description="Changes apply at once. Deactivating a user also signs them out."
      submitLabel="Save"
      action={() => updateUserAction(user.id, { role, isActive: access === "active" })}
    >
      {(fields) => (
        <>
          <SelectField label="Role" value={role} options={ROLE_LABELS} onChange={setRole} error={fields.role} />
          <SelectField
            label="Access"
            value={access}
            options={ACCESS_LABELS}
            onChange={setAccess}
            error={fields.isActive}
          />
        </>
      )}
    </FormDialog>
  );
}

export function SetPasswordDialog({ user }: { user: UserRow }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm">
          Set password<span className="sr-only"> for {user.name}</span>
        </Button>
      }
      title={`Set password for ${user.name}`}
      description="This signs the user out everywhere, and is recorded in the history."
      submitLabel="Set password"
      action={(form) => setPasswordAction(user.id, String(form.get("password")))}
    >
      {(fields) => (
        <Field label="New password" hint={PASSWORD_HINT} error={fields.password}>
          {(control) => <Input {...control} name="password" type="password" autoComplete="new-password" />}
        </Field>
      )}
    </FormDialog>
  );
}
