"use client";

import { useState, type FormEvent } from "react";
import {
  addComponentAction,
  previewComponentsAction,
  removeComponentAction,
  saveComponentsAction,
} from "@/app/(app)/versions/[id]/components/actions";
import { Field, FormError, SelectField, useAction } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ECOSYSTEMS, type EcosystemType } from "@/domain/vulnerabilities/ecosystems";
import { SKIP_LABELS } from "@/lib/labels";
import type { SbomPreview } from "@/sbom/preview";

type FormProps = Readonly<{
  versionId: string;
  /** The revision this page shows. Changes to an older one are refused. */
  revision: number;
}>;

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function Names({ title, names, count = names.length }: { title: string; names: readonly string[]; count?: number }) {
  return (
    <details>
      <summary className="cursor-pointer">{title}</summary>
      {/* Reachable by keyboard, because the list can be longer than its box. */}
      <ul tabIndex={0} aria-label={title} className="max-h-64 overflow-y-auto pl-4 font-mono text-sm wrap-anywhere">
        {names.map((name, index) => (
          <li key={index}>{name}</li>
        ))}
        {count > names.length && <li>… and {count - names.length} more</li>}
      </ul>
    </details>
  );
}

function Preview({ preview, isChecked }: { preview: SbomPreview; isChecked: boolean }) {
  const { total, sent, skipped, ignored } = preview;
  return (
    <section aria-labelledby="preview" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <h3 id="preview" className="font-semibold">
        Preview
      </h3>
      <p>{counted(total, "package", "packages")} recognised. Nothing has been saved yet.</p>
      {sent.length > 0 && (
        <div>
          <p>
            {isChecked
              ? "These leave the network when vulnerabilities are checked, because OSV.dev is asked about them:"
              : "These would leave the network if vulnerability checks were switched on:"}
          </p>
          <Names title={counted(sent.length, "name and version", "names and versions")} names={sent} />
        </div>
      )}
      {skipped.map(({ reason, count, names }) => (
        <Names
          key={reason}
          title={`${counted(count, "package", "packages")} cannot be checked: ${SKIP_LABELS[reason]}`}
          names={names}
          count={count}
        />
      ))}
      {ignored.count > 0 && (
        <Names
          title={`${counted(ignored.count, "entry", "entries")} will not be in the list`}
          names={ignored.examples.map(({ name, reason }) => `${name}: ${reason}`)}
          count={ignored.count}
        />
      )}
    </section>
  );
}

export function ComponentUpload({ versionId, revision, isChecked }: FormProps & { isChecked: boolean }) {
  const { run, isPending, failure, setFailure, fields } = useAction();
  const [preview, setPreview] = useState<SbomPreview | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    form.set("expectedRevision", String(revision));
    if (!preview) {
      run(() => previewComponentsAction(form), setPreview);
      return;
    }
    run(
      () => saveComponentsAction(versionId, form),
      () => {
        setPreview(null);
        element.reset();
      },
    );
  }

  function forgetPreview() {
    setPreview(null);
    setFailure(null);
  }

  return (
    <form method="post" onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
      <Field
        label="CycloneDX or SPDX file"
        hint="As JSON, up to 5 MB. It replaces the whole list. Answers for packages that stay the same are kept."
        error={fields.file}
      >
        {(control) => (
          <Input {...control} name="file" type="file" accept=".json,application/json" disabled={isPending} onChange={forgetPreview} className="bg-card" />
        )}
      </Field>
      <FormError failure={failure} />
      {preview && <Preview preview={preview} isChecked={isChecked} />}
      <Button type="submit" disabled={isPending} className="self-start">
        {preview ? "Save list" : "Preview"}
      </Button>
    </form>
  );
}

export function PackageForm({ versionId, revision }: FormProps) {
  const { run, isPending, failure, fields } = useAction();
  const [type, setType] = useState<EcosystemType>("pypi");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    const input = { type, name: String(form.get("name")), version: String(form.get("version")), expectedRevision: revision };
    run(
      () => addComponentAction(versionId, input),
      () => element.reset(),
    );
  }

  return (
    <form method="post" onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <SelectField label="Kind" value={type} options={ECOSYSTEMS} onChange={setType} error={fields.type} />
        <Field label="Name" error={fields.name}>
          {(control) => <Input {...control} name="name" className="bg-card" />}
        </Field>
        <Field label="Version" error={fields.version}>
          {(control) => <Input {...control} name="version" className="bg-card" />}
        </Field>
      </div>
      <FormError failure={failure} />
      <Button type="submit" variant="outline" disabled={isPending} className="self-start">
        Add package
      </Button>
    </form>
  );
}

export function RemoveButton({ versionId, revision, packageKey, label }: FormProps & { packageKey: string; label: string }) {
  const { run, isPending, failure } = useAction();
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={isPending}
        aria-label={`Remove ${label}`}
        onClick={() => run(() => removeComponentAction(versionId, { key: packageKey, expectedRevision: revision }))}
      >
        Remove
      </Button>
      <FormError failure={failure} />
    </>
  );
}
