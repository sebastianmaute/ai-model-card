"use client";

import { useState } from "react";
import { addFindingAction, takeOverAction } from "@/app/(app)/versions/[id]/findings/actions";
import { Field, FormError, SelectField, useAction } from "@/components/form";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Severity } from "@/domain/vulnerabilities/finding";
import { SEVERITY_LABELS } from "@/lib/labels";

function NewFindingFields({ fields }: { fields: Readonly<Record<string, string>> }) {
  const [severity, setSeverity] = useState<Severity>("unknown");
  return (
    <>
      <Field label="Title" error={fields.title}>
        {(control) => <Input {...control} name="title" />}
      </Field>
      <Field label="Description" error={fields.description}>
        {(control) => <Textarea {...control} name="description" rows={5} />}
      </Field>
      <SelectField label="Severity" value={severity} options={SEVERITY_LABELS} onChange={setSeverity} error={fields.severity} />
      <input type="hidden" name="severity" value={severity} />
      <Field
        label="Link"
        hint="Optional. For example to AVID, the AI Incident Database or a test report."
        error={fields.url}
      >
        {(control) => <Input {...control} name="url" type="url" />}
      </Field>
    </>
  );
}

export function AddFindingDialog({ versionId }: { versionId: string }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" className="self-start">
          Add a finding
        </Button>
      }
      title="Add a finding"
      description="For problems of the model itself. A finding cannot be changed or deleted afterwards."
      submitLabel="Add"
      action={(form) =>
        addFindingAction(versionId, {
          title: String(form.get("title")),
          description: String(form.get("description")),
          severity: form.get("severity") as Severity,
          url: String(form.get("url")),
        })
      }
    >
      {(fields) => <NewFindingFields fields={fields} />}
    </FormDialog>
  );
}

type Offer = Readonly<{ id: string; kind: "answer" | "finding"; title: string; text: string }>;

type TakeOverFormProps = Readonly<{ versionId: string; fromVersion: string; offers: readonly Offer[] }>;

/** Everything is selected at first, because most answers stay true. */
export function TakeOverForm({ versionId, fromVersion, offers }: TakeOverFormProps) {
  const { run, isPending, failure } = useAction();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const chosen = offers.filter(({ id }) => !excluded.has(id));
  const idsOf = (kind: Offer["kind"]) => chosen.filter((offer) => offer.kind === kind).map(({ id }) => id);
  const toggle = (id: string) =>
    setExcluded(excluded.has(id) ? new Set([...excluded].filter((other) => other !== id)) : new Set([...excluded, id]));

  return (
    <section aria-labelledby="take-over" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 id="take-over" className="text-lg font-semibold">
        From version {fromVersion}
      </h2>
      <p>
        These answers and findings may still apply. Serious ones need to be confirmed again, because this version may use
        a component differently.
      </p>
      <FormError failure={failure} />
      {/* Reachable by keyboard, because the list can be longer than its box. */}
      <ul tabIndex={0} aria-label="Answers and findings" className="flex max-h-96 flex-col gap-2 overflow-y-auto">
        {offers.map(({ id, title, text }) => (
          <li key={id}>
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={!excluded.has(id)}
                onChange={() => toggle(id)}
                className="mt-1 size-4 shrink-0 accent-primary"
              />
              <span className="wrap-anywhere">
                <span className="font-medium">{title}</span>
                <span className="block text-sm whitespace-pre-wrap text-muted-foreground">{text}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <Button
        className="self-start"
        disabled={isPending || chosen.length === 0}
        onClick={() => run(() => takeOverAction(versionId, { answerIds: idsOf("answer"), findingIds: idsOf("finding") }))}
      >
        Take over selected
      </Button>
    </section>
  );
}
