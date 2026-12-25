import type { Metadata } from "next";
import { CertificateUpload, RemoveCertificateButton, RequestForm } from "@/components/certificate-form";
import { ProviderForm, StopTrustingButton, SwitchOffButton, TrustStoredButton } from "@/components/provider-form";
import { DamagedSettings, SettingsChanges, SignersTable, TrustedCertificates } from "@/components/settings-tables";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { getDb } from "@/db/client";
import type { TrustedSigner } from "@/db/schema";
import { requireActor } from "@/lib/actor";
import { formatDate } from "@/lib/dates";
import { env } from "@/lib/env";
import { certificateOverview, type CertificateOverview } from "@/lib/evidence-key";
import { orNotFound } from "@/lib/pages";
import { effectiveSettings, settingsHistory, storedSettings, type AppSettings, type EffectiveSettings } from "@/services/settings";
import { unexpectedSigners } from "@/services/timestamp-settings";

export const metadata: Metadata = { title: "Settings" };

type ProviderProps = Readonly<{
  inForce: EffectiveSettings;
  stored: AppSettings;
  /** Signers of stored proofs that are not trusted, or would not be after the first choice. */
  others: readonly TrustedSigner[];
}>;

function Provider({ inForce, stored, others }: ProviderProps) {
  const { timestampUrl, signers } = inForce;
  const isEverythingOnServer = timestampUrl.isFromServer && signers.isFromServer;
  return (
    <section aria-labelledby="provider" className="flex flex-col gap-4">
      <h2 id="provider" className="text-lg font-semibold">
        Timestamp provider
      </h2>
      <p className="text-sm text-muted-foreground">
        A timestamp proves that the history already existed at that time. The provider only receives a hash. The daily
        command <code>pnpm anchor-history</code> asks for one.
      </p>
      <p>{timestampUrl.value ? `Current provider: ${timestampUrl.value}` : "No provider is chosen."}</p>
      {timestampUrl.value && !timestampUrl.isFromServer && <SwitchOffButton />}
      {/* The key resets the form when the saved address changes. */}
      <ProviderForm
        key={timestampUrl.value}
        url={timestampUrl.value ?? ""}
        isUrlOnServer={timestampUrl.isFromServer}
        canTrust={!isEverythingOnServer}
      />
      <h3 className="font-semibold">Trusted certificates</h3>
      <p className="text-sm text-muted-foreground">
        Someone who controls the whole database could also change this list. For the strongest protection, set the
        fingerprints as TIMESTAMP_CERTIFICATES in the .env file of the server.
      </p>
      <TrustedCertificates
        inForce={signers}
        stored={stored.trustedSigners}
        action={(signer) => <StopTrustingButton signer={signer} />}
      />
      {others.length > 0 && (
        <>
          <p>
            {signers.value === null
              ? "These also signed stored proofs. As soon as you trust any certificate, their proofs count as “unexpected signer” until you trust them too:"
              : "These signed stored proofs, but are not trusted:"}
          </p>
          <SignersTable
            label="Other signers"
            signers={others}
            action={signers.isFromServer ? undefined : (signer) => <TrustStoredButton signer={signer} />}
          />
        </>
      )}
    </section>
  );
}

type CertificateProps = Readonly<{ overview: CertificateOverview; isOnServer: boolean; hasStored: boolean }>;

function Certificate({ overview: { hasKey, details, warning }, isOnServer, hasStored }: CertificateProps) {
  return (
    <section aria-labelledby="certificate" className="flex flex-col gap-4">
      <h2 id="certificate" className="text-lg font-semibold">
        Certificate from your CA
      </h2>
      <p className="text-sm text-muted-foreground">
        With a certificate, others can check with your company&apos;s CA who signed an evidence package.
      </p>
      {warning && (
        <Alert variant="destructive">
          <AlertDescription>{warning}</AlertDescription>
        </Alert>
      )}
      {!hasKey && !warning && (
        <p>
          This server has no signing key yet, so it offers no evidence packages. Set EVIDENCE_KEY_FILE in the .env file,
          run <code>pnpm create-signing-key</code> on the server and restart the app.
        </p>
      )}
      {details && (
        <p>
          “{details.name}”, issued by “{details.issuer}”, expires {formatDate(details.expires.toISOString().slice(0, 10))}
        </p>
      )}
      {hasKey && !details && !warning && <p>Packages are signed without a certificate.</p>}
      {isOnServer && <p>Set on the server.</p>}
      {hasStored && !isOnServer && <RemoveCertificateButton />}
      {hasKey && <RequestForm />}
      {hasKey && !isOnServer && <CertificateUpload />}
    </section>
  );
}

export default async function SettingsPage() {
  const actor = await requireActor();
  const db = getDb();
  const inForce = await effectiveSettings(db, env());
  const [others, stored, changes, overview] = await orNotFound(
    Promise.all([
      unexpectedSigners(db, actor, inForce.signers.value ?? []),
      storedSettings(db),
      settingsHistory(db, actor),
      certificateOverview(db),
    ]),
  );
  return (
    <div className="flex max-w-5xl flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p>Values in the .env file of the server win over the ones here. Every change is kept in the history.</p>
      </div>
      <DamagedSettings changes={changes} />
      <Provider inForce={inForce} stored={stored} others={others} />
      <Certificate overview={overview} isOnServer={inForce.certificates.isFromServer} hasStored={stored.certificates.length > 0} />
      <section aria-labelledby="changes" className="flex flex-col gap-4">
        <h2 id="changes" className="text-lg font-semibold">
          Changes
        </h2>
        <SettingsChanges changes={changes} />
      </section>
    </div>
  );
}
