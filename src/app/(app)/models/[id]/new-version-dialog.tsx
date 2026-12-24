"use client";

import { createVersionAction } from "@/app/(app)/versions/[id]/actions";
import { Field } from "@/components/form";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function NewVersionDialog({ modelId }: { modelId: string }) {
  return (
    <FormDialog
      trigger={<Button>New version</Button>}
      title="New version"
      description="It starts as a draft with a copy of the newest version's card. Approved versions stay approved."
      submitLabel="Create version"
      action={(form) => createVersionAction(modelId, String(form.get("label")))}
    >
      {(fields) => (
        <Field label="Version" hint="For example 2.0" error={fields.label}>
          {(control) => <Input {...control} name="label" />}
        </Field>
      )}
    </FormDialog>
  );
}
