import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { TrustedSigner } from "@/db/schema";
import { describeCertificate } from "@/evidence/certificate";
import { formatDate, formatDateTime } from "@/lib/dates";
import { SETTINGS_HISTORY_LIMIT, type AppSettings, type EffectiveSettings, type SettingsHistoryRow } from "@/services/settings";

type SignersTableProps = Readonly<{
  label: string;
  signers: readonly TrustedSigner[];
  /** What an admin can do with each certificate. */
  action?: (signer: TrustedSigner) => ReactNode;
}>;

export function SignersTable({ label, signers, action }: SignersTableProps) {
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow>
          <TableHead>Signer</TableHead>
          <TableHead>Issuer</TableHead>
          <TableHead>Expires</TableHead>
          <TableHead>Fingerprint</TableHead>
          {action && <TableHead>Actions</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {signers.map((signer) => (
          <TableRow key={signer.fingerprint}>
            <TableCell className="wrap-anywhere whitespace-normal">{signer.signer}</TableCell>
            <TableCell className="wrap-anywhere whitespace-normal">{signer.issuer}</TableCell>
            <TableCell>{formatDate(signer.expires.slice(0, 10))}</TableCell>
            <TableCell className="font-mono text-xs wrap-anywhere whitespace-normal">{signer.fingerprint}</TableCell>
            {action && <TableCell>{action(signer)}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

type TrustedProps = Readonly<{
  inForce: EffectiveSettings["signers"];
  stored: AppSettings["trustedSigners"];
  action?: SignersTableProps["action"];
}>;

/** Whom the app trusts to sign timestamps, and who decided that. */
export function TrustedCertificates({ inForce, stored, action }: TrustedProps) {
  if (inForce.value === null) {
    return <p>No certificates are chosen yet, so timestamps of any signer are accepted and shown as “Signer not checked”.</p>;
  }
  if (inForce.isFromServer) {
    return (
      <div>
        <p>Trusted certificates, set on the server:</p>
        <ul aria-label="Trusted certificates" className="font-mono text-sm wrap-anywhere">
          {[...new Set(inForce.value)].map((fingerprint) => (
            <li key={fingerprint}>{fingerprint}</li>
          ))}
        </ul>
      </div>
    );
  }
  if (!stored || stored.length === 0) return <p>No certificate is trusted, so every timestamp counts as “unexpected signer”.</p>;
  return <SignersTable label="Trusted certificates" signers={stored} action={action} />;
}

function certificateText([own]: AppSettings["certificates"]): string {
  if (own === undefined) return "None";
  try {
    const { name, issuer, expires } = describeCertificate(own);
    return `${name}, issued by ${issuer}, expires ${formatDate(expires.toISOString().slice(0, 10))}`;
  } catch {
    // Only possible if someone changed the database. The integrity check reports that.
    return "Damaged";
  }
}

function signersText(signers: AppSettings["trustedSigners"]): string {
  if (signers === null) return "Any";
  return signers.map(({ signer, fingerprint }) => `${signer} (${fingerprint})`).join(", ") || "None";
}

/** Without this, damaged settings would look as if nobody had ever chosen any. */
export function DamagedSettings({ changes: [newest] }: { changes: readonly SettingsHistoryRow[] }) {
  if (newest?.settings !== null) return null;
  return (
    <Alert variant="destructive">
      <AlertDescription>
        The settings saved in the app are damaged, so the app uses none of them. Someone may have changed the database
        directly: look at the Integrity page. As soon as an admin saves a setting here, it replaces the damaged ones, and
        the others have to be chosen again. Until the certificate from your CA is uploaded again or set on the server,
        evidence packages are signed without it.
      </AlertDescription>
    </Alert>
  );
}

function SettingsCells({ settings }: Pick<SettingsHistoryRow, "settings">) {
  if (settings === null) return <TableCell colSpan={3}>Damaged</TableCell>;
  return (
    <>
      <TableCell className="wrap-anywhere whitespace-normal">{settings.timestampUrl ?? "None"}</TableCell>
      <TableCell className="wrap-anywhere whitespace-normal">{signersText(settings.trustedSigners)}</TableCell>
      <TableCell className="wrap-anywhere whitespace-normal">{certificateText(settings.certificates)}</TableCell>
    </>
  );
}

export function SettingsChanges({ changes }: { changes: readonly SettingsHistoryRow[] }) {
  if (changes.length === 0) return <p>Nothing has been changed in the app yet.</p>;
  return (
    <>
      {changes.length === SETTINGS_HISTORY_LIMIT && (
        <p className="text-sm text-muted-foreground">Shows the latest {SETTINGS_HISTORY_LIMIT} changes.</p>
      )}
      <Table aria-label="Changes">
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            <TableHead>By</TableHead>
            <TableHead>Provider</TableHead>
            <TableHead>Trusted certificates</TableHead>
            <TableHead>Certificate from the CA</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {changes.map(({ id, at, actorName, settings }) => (
            <TableRow key={id}>
              <TableCell>{formatDateTime(at)}</TableCell>
              <TableCell className="min-w-32 wrap-anywhere whitespace-normal">{actorName ?? "Unknown"}</TableCell>
              <SettingsCells settings={settings} />
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}
