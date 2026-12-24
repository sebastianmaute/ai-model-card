"use client";

import { useState, type FormEvent } from "react";
import { createModelAction } from "@/app/(app)/versions/[id]/actions";
import { Field, FormError, SelectField, useAction } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Origin, Risk } from "@/domain/lifecycle";
import { ORIGIN_LABELS, RISK_LABELS } from "@/lib/labels";

type NewModelFormProps = Readonly<{
  actorId: string;
  /** Empty when the model always belongs to the person who creates it. */
  owners: readonly Readonly<{ id: string; name: string }>[];
}>;

export function NewModelForm({ actorId, owners }: NewModelFormProps) {
  const { run, isPending, failure, fields } = useAction();
  const [origin, setOrigin] = useState<Origin>("in_house");
  const [risk, setRisk] = useState<Risk>("medium");
  const [ownerId, setOwnerId] = useState(actorId);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const provider = origin === "third_party" ? String(form.get("provider")) : null;
    run(() =>
      createModelAction({
        name: String(form.get("name")),
        label: String(form.get("label")),
        origin,
        provider,
        ownerId,
        risk,
      }),
    );
  }

  return (
    <form method="post" onSubmit={submit} className="flex flex-col gap-4">
      <FormError failure={failure} />
      <Field label="Model name" error={fields.name}>
        {(control) => <Input {...control} name="name" className="bg-card" />}
      </Field>
      <Field label="First version" error={fields.label}>
        {(control) => <Input {...control} name="label" defaultValue="1.0" className="bg-card" />}
      </Field>
      <SelectField label="Origin" value={origin} options={ORIGIN_LABELS} onChange={setOrigin} error={fields.origin} />
      {origin === "third_party" && (
        <Field label="Provider" error={fields.provider}>
          {(control) => <Input {...control} name="provider" className="bg-card" />}
        </Field>
      )}
      {owners.length > 0 && (
        <SelectField
          label="Owner"
          value={ownerId}
          options={Object.fromEntries(owners.map((owner) => [owner.id, owner.name]))}
          onChange={setOwnerId}
          error={fields.ownerId}
        />
      )}
      <SelectField label="Risk level" value={risk} options={RISK_LABELS} onChange={setRisk} error={fields.risk} />
      <Button type="submit" disabled={isPending} className="self-start">
        Create model
      </Button>
    </form>
  );
}
