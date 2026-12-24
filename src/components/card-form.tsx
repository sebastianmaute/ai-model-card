"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { saveCardAction } from "@/app/(app)/versions/[id]/actions";
import { DetailsFields, readDetails } from "@/components/details-fields";
import { Field, FormError, SelectField, useAction } from "@/components/form";
import { useUnsavedChanges } from "@/components/unsaved-changes";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SECTIONS, type Card, type SectionKey } from "@/domain/card";
import type { Details } from "@/domain/details";
import type { Risk } from "@/domain/lifecycle";
import { RISK_LABELS } from "@/lib/labels";

const HINTS: Readonly<Record<SectionKey, string>> = {
  purpose: "What the model is for, and who uses it.",
  outOfScope: "What it must not be used for.",
  trainingData: "Sources, time span and known gaps. For third-party models, “not disclosed by provider” is acceptable.",
  evaluation: "How it was tested, on which data, and the results.",
  limitations: "Where it works poorly or not at all.",
  risks: "What can go wrong, and what reduces the risk.",
  contacts: "Who answers questions and handles incidents.",
};

type CardFormProps = Readonly<{
  versionId: string;
  card: Card;
  details: Details;
  risk: Risk;
  revision: number;
}>;

export function CardForm({ versionId, card, details, risk: savedRisk, revision }: CardFormProps) {
  const router = useRouter();
  const { run, isPending, failure, fields } = useAction();
  const { markChanged, markSaved } = useUnsavedChanges();
  const [risk, setRisk] = useState<Risk>(savedRisk);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: SectionKey) => String(form.get(key));
    const edited: Card = {
      purpose: text("purpose"),
      outOfScope: text("outOfScope"),
      trainingData: text("trainingData"),
      evaluation: text("evaluation"),
      limitations: text("limitations"),
      risks: text("risks"),
      contacts: text("contacts"),
    };
    run(
      () =>
        saveCardAction(versionId, { card: edited, details: readDetails(form), risk, expectedRevision: revision }),
      () => {
        markSaved();
        router.push(`/versions/${versionId}`);
      },
    );
  }

  return (
    <form method="post" onSubmit={submit} onInput={markChanged} className="flex max-w-3xl flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        You can format the text with Markdown. Sections may stay empty until you submit the card for review.
      </p>
      <div className="max-w-xs">
        <SelectField
          label="Risk level"
          value={risk}
          options={RISK_LABELS}
          onChange={(next) => {
            markChanged();
            setRisk(next);
          }}
          error={fields.risk}
        />
      </div>
      {SECTIONS.map(({ key, title }) => (
        <Field key={key} label={title} hint={HINTS[key]} error={fields[`card.${key}`]}>
          {(control) => (
            <Textarea {...control} name={key} defaultValue={card[key]} rows={6} className="bg-card" />
          )}
        </Field>
      ))}
      <DetailsFields details={details} errors={fields} />
      <FormError failure={failure} />
      <Button type="submit" disabled={isPending} className="self-start">
        Save card
      </Button>
    </form>
  );
}
