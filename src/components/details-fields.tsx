import { Field } from "@/components/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Details } from "@/domain/details";
import { DETAIL_LABELS } from "@/lib/detail-rows";

const HINTS: Readonly<Record<keyof Details, string>> = {
  license: "An SPDX expression such as Apache-2.0, or the name of the licence.",
  baseModel: "The model this one was made from, if any.",
  datasets: "One per line. A web address can follow the name.",
  downloadUrl: "Where the model file can be downloaded.",
  sha256: "Identifies the exact file that was reviewed.",
  logLocation: "Where the system that uses this model keeps its logs.",
  logRetentionMonths: "For high-risk systems, the EU AI Act asks for at least six months.",
};

export function readDetails(form: FormData): Details {
  const text = (key: keyof Details) => String(form.get(key) ?? "");
  const months = text("logRetentionMonths").trim();
  return {
    license: text("license"),
    baseModel: text("baseModel"),
    datasets: text("datasets"),
    downloadUrl: text("downloadUrl"),
    sha256: text("sha256"),
    logLocation: text("logLocation"),
    logRetentionMonths: months === "" ? null : Number(months),
  };
}

type DetailsFieldsProps = Readonly<{ details: Details; errors: Readonly<Record<string, string>> }>;

export function DetailsFields({ details, errors }: DetailsFieldsProps) {
  return (
    <fieldset className="flex flex-col gap-6">
      <legend className="mb-4 text-lg font-semibold">Model details (optional)</legend>
      {(Object.keys(DETAIL_LABELS) as (keyof Details)[]).map((key) => (
        <Field key={key} label={DETAIL_LABELS[key]} hint={HINTS[key]} error={errors[`details.${key}`]}>
          {(control) =>
            key === "datasets" ? (
              <Textarea {...control} name={key} defaultValue={details[key]} rows={3} className="bg-card" />
            ) : (
              <Input
                {...control}
                name={key}
                type={key === "logRetentionMonths" ? "number" : "text"}
                defaultValue={details[key] ?? ""}
                className="bg-card"
              />
            )
          }
        </Field>
      ))}
    </fieldset>
  );
}
