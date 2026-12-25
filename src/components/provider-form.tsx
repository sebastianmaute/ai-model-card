"use client";

import { useState, type FormEvent } from "react";
import {
  removeSignerAction,
  switchProviderOffAction,
  testProviderAction,
  trustProviderAction,
  trustStoredSignerAction,
} from "@/app/(app)/settings/actions";
import { Field, FormError, useAction } from "@/components/form";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TrustedSigner } from "@/db/schema";
import { formatDate } from "@/lib/dates";

type ProviderFormProps = Readonly<{
  /** The address in force, or an empty text. */
  url: string;
  isUrlOnServer: boolean;
  /** False if everything about the provider is set on the server. */
  canTrust: boolean;
}>;

function Tested({ signer }: { signer: TrustedSigner }) {
  return (
    <div role="status" className="flex flex-col gap-1 rounded-lg border bg-card p-4">
      <p>
        Signed by “{signer.signer}”, issued by “{signer.issuer}”, expires {formatDate(signer.expires.slice(0, 10))}
      </p>
      <p>
        Fingerprint: <span className="font-mono text-sm wrap-anywhere">{signer.fingerprint}</span>
      </p>
      <p className="text-sm text-muted-foreground">
        Anyone can use any name. Compare the fingerprint with the one that the provider publishes.
      </p>
    </div>
  );
}

/** Nothing can be saved before a test has shown who signs the timestamps of this address. */
export function ProviderForm({ url, isUrlOnServer, canTrust }: ProviderFormProps) {
  const { run, isPending, failure, setFailure, fields } = useAction();
  const [address, setAddress] = useState(url);
  const [tested, setTested] = useState<TrustedSigner | null>(null);

  function change(next: string) {
    setAddress(next);
    setTested(null);
    setFailure(null);
  }

  function test(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTested(null);
    run(() => testProviderAction(address), setTested);
  }

  function save({ fingerprint }: TrustedSigner) {
    run(
      () => trustProviderAction({ url: address, fingerprint }),
      () => setTested(null),
    );
  }

  return (
    <form method="post" onSubmit={test} noValidate className="flex max-w-3xl flex-col gap-4">
      <Field
        label="Address"
        hint={isUrlOnServer ? "Set on the server." : "Of a service for RFC 3161 timestamps, beginning with http:// or https://."}
        error={fields.url}
      >
        {(control) => (
          <Input
            {...control}
            value={address}
            readOnly={isUrlOnServer}
            disabled={isPending}
            onChange={(event) => change(event.target.value)}
            className="bg-card"
          />
        )}
      </Field>
      <FormError failure={failure} />
      {tested && <Tested signer={tested} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" disabled={isPending}>
          Test
        </Button>
        {tested && canTrust && (
          <Button type="button" disabled={isPending} onClick={() => save(tested)}>
            Trust and save
          </Button>
        )}
      </div>
    </form>
  );
}

/** Outside the form above, because a dialog in it would also submit that form. */
export function SwitchOffButton() {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" className="self-start">
          Switch off
        </Button>
      }
      title="Switch the timestamp provider off"
      description="There will be no new timestamps for the history or for evidence packages. Stored proofs are kept and still checked."
      submitLabel="Switch off"
      action={() => switchProviderOffAction()}
    >
      {() => null}
    </FormDialog>
  );
}

export function StopTrustingButton({ signer }: { signer: TrustedSigner }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" aria-label={`Stop trusting ${signer.signer}`}>
          Stop trusting
        </Button>
      }
      title={`Stop trusting ${signer.signer}`}
      description="Stored proofs that were signed with this certificate will be reported as “unexpected signer” on the Integrity page and by the daily commands. If the current provider still uses this certificate, its new timestamps will be refused."
      submitLabel="Stop trusting"
      action={() => removeSignerAction(signer.fingerprint)}
    >
      {() => <p className="font-mono text-sm wrap-anywhere">{signer.fingerprint}</p>}
    </FormDialog>
  );
}

export function TrustStoredButton({ signer }: { signer: TrustedSigner }) {
  return (
    <FormDialog
      trigger={
        <Button variant="outline" size="sm" aria-label={`Trust ${signer.signer}`}>
          Trust
        </Button>
      }
      title={`Trust ${signer.signer}`}
      description="Only do this if you know that the fingerprint belongs to a provider that you used."
      submitLabel="Trust"
      action={() => trustStoredSignerAction(signer.fingerprint)}
    >
      {() => <p className="font-mono text-sm wrap-anywhere">{signer.fingerprint}</p>}
    </FormDialog>
  );
}
