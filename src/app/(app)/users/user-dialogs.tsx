"use client";

import { useState } from "react";
import { Field, SelectField } from "@/components/form";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Role } from "@/domain/lifecycle";
import { ROLE_LABELS } from "@/lib/labels";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-rules";
import type { UserRow } from "@/services/users";
import { createUserAction, setPasswordAction, updateUserAction } from "./actions";

const PASSWORD_HINT = `At least ${MIN_PASSWORD_LENGTH} characters. Give it to the user in person or by phone.`;
const ACCESS_LABELS = { active: "Active", deactivated: "Deactivated" } as const;

type AccessChoice = keyof typeof ACCESS_LABELS;
type FieldProps<T> = Readonly<{ initial: T; error?: string }>;

// These keep their choice inside the dialog, so that it is forgotten when the dialog closes.

function RoleField({ initial, error }: FieldProps<Role>) {
  const [role, setRole] = useState(initial);
  return (
    <>
      <SelectField label="Role" value={role} options={ROLE_LABELS} onChange={setRole} error={error} />
      <input type="hidden" name="role" value={role} />
    </>
  );
}

function AccessField({ initial, error }: FieldProps<AccessChoice>) {
  const [access, setAccess] = useState(initial);
  return (
    <>
      <SelectField label="Access" value={access} options={ACCESS_LABELS} onChange={setAccess} error={error} />
      <input type="hidden" name="access" value={access} />
    </>
  );
}

const roleIn = (form: FormData) => form.get("role") as Role;

export function AddUserDialog() {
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
          role: roleIn(form),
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
          <RoleField initial="viewer" error={fields.role} />
        </>
      )}
    </FormDialog>
  );
}

export function EditUserDialog({ user }: { user: UserRow }) {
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
      action={(form) => updateUserAction(user.id, { role: roleIn(form), isActive: form.get("access") === "active" })}
    >
      {(fields) => (
        <>
          <RoleField initial={user.role} error={fields.role} />
          <AccessField initial={user.isActive ? "active" : "deactivated"} error={fields.isActive} />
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
