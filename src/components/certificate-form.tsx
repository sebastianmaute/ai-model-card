"use client";

import type { FormEvent } from "react";
import { removeCertificateAction, saveCertificateAction } from "@/app/(app)/settings/actions";
import { Field, FormError, useAction } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** The server checks this too. Here it only prevents sending a large file for nothing. */
const MAX_FILE_BYTES = 100_000;

/** A plain form, because the address returns a file and not a page. */
export function RequestForm() {
  return (
    <form method="get" action="/settings/request" className="flex max-w-3xl flex-col gap-4">
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Name in the certificate" hint="People who check a package compare this name.">
          {(control) => (
            <Input {...control} name="name" defaultValue="Model Card Registry" required maxLength={64} className="bg-card" />
          )}
        </Field>
        <Field label="Organisation" hint="Optional.">
          {(control) => <Input {...control} name="organisation" maxLength={64} className="bg-card" />}
        </Field>
      </div>
      <Button type="submit" variant="outline" className="self-start">
        Download request
      </Button>
    </form>
  );
}

export function CertificateUpload() {
  const { run, isPending, failure, setFailure, fields } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const file = new FormData(element).get("file");
    const refuse = (message: string) =>
      setFailure({ ok: false, message: "Please check the marked fields.", fields: { file: message } });
    if (!(file instanceof File) || file.size === 0) return refuse("Choose a file.");
    if (file.size > MAX_FILE_BYTES) return refuse("This file is too large.");
    run(
      async () => saveCertificateAction(await file.text()),
      () => element.reset(),
    );
  }

  return (
    <form method="post" onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
      <Field
        label="Certificate file"
        hint="The CA's answer in PEM format: your certificate first, then any CAs between it and the company's CA. Never a private key."
        error={fields.file}
      >
        {(control) => (
          <Input {...control} name="file" type="file" disabled={isPending} onChange={() => setFailure(null)} className="bg-card" />
        )}
      </Field>
      <FormError failure={failure} />
      <Button type="submit" disabled={isPending} className="self-start">
        Upload certificate
      </Button>
    </form>
  );
}

export function RemoveCertificateButton() {
  const { run, isPending, failure } = useAction();
  return (
    <>
      <Button variant="outline" disabled={isPending} onClick={() => run(removeCertificateAction)} className="self-start">
        Remove certificate
      </Button>
      <FormError failure={failure} />
    </>
  );
}
