import type { Metadata } from "next";
import { SettingsChanges, TrustedCertificates } from "@/components/settings-tables";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/actor";
import { env } from "@/lib/env";
import { certificateOverview } from "@/lib/evidence-key";
import { orNotFound } from "@/lib/pages";
import { formatDateTime } from "@/lib/dates";
import { listProofs, type Proof } from "@/services/anchors";
import { integrityReport } from "@/services/integrity";
import { effectiveSettings, settingsHistory, storedSettings } from "@/services/settings";

export const metadata: Metadata = { title: "Integrity" };

const SHOWN_PROBLEMS = 100;

const PROOF_STATES: Readonly<Record<Proof["state"], string>> = {
  confirmed: "Confirmed",
  signerUnchecked: "Signer not checked",
  blockUnchecked: "Block not checked",
  unexpected: "Unexpected signer",
  pending: "Pending",
  damaged: "Damaged",
};

function Proofs({ proofs, isOn }: { proofs: readonly Proof[]; isOn: boolean }) {
  return (
    <section aria-labelledby="proofs" className="flex flex-col gap-3">
      <h2 id="proofs" className="text-lg font-semibold">
        Outside proofs
      </h2>
      <p className="text-sm text-muted-foreground">
        A timestamp service or the Bitcoin blockchain confirms the hash of an entry, and with it everything before.
        Without such a proof, someone with full access to the database could rewrite the whole history unnoticed. They
        could also delete the proofs stored here, so compare saved output of the daily command with the current history.
      </p>
      <p className="text-sm text-muted-foreground">
        “Not checked” means that you should compare the certificate with the one from the timestamp service, or the
        merkle root with a block explorer.
      </p>
      {proofs.length === 0 ? (
        <p>
          There are no outside proofs yet.{" "}
          {isOn
            ? "The daily command pnpm anchor-history adds them."
            : "An admin can choose a timestamp provider on the Settings page."}
        </p>
      ) : (
        <Table aria-label="Outside proofs">
          <TableHeader>
            <TableRow>
              <TableHead>Up to entry</TableHead>
              <TableHead>Service</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Time in the proof</TableHead>
              <TableHead>Details</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {proofs.map((proof, index) => (
              <TableRow key={index}>
                <TableCell>{proof.seq}</TableCell>
                <TableCell>{proof.provider}</TableCell>
                <TableCell>{PROOF_STATES[proof.state]}</TableCell>
                <TableCell>{proof.provenAt ? formatDateTime(proof.provenAt) : ""}</TableCell>
                <TableCell className="wrap-anywhere whitespace-normal">{proof.detail}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

export default async function IntegrityPage() {
  const actor = await requireActor();
  const db = getDb();
  const { signers, timestampUrl } = await effectiveSettings(db, env());
  const [{ entries, headHash, problems }, proofs, stored, changes, { warning }] = await orNotFound(
    Promise.all([
      integrityReport(db, actor, { timestampSigners: signers.value }),
      listProofs(db, actor, signers.value),
      storedSettings(db),
      settingsHistory(db, actor),
      certificateOverview(db),
    ]),
  );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Integrity</h1>
      <p>
        Every history entry contains a hash of the entry before it. This page recalculates all of them, and checks that
        each version still matches its history.
      </p>
      {problems.length === 0 ? (
        <Alert>
          <AlertTitle>No problems found</AlertTitle>
          <AlertDescription>The entries fit together, follow the approval rules, and match all versions.</AlertDescription>
        </Alert>
      ) : (
        <Alert variant="destructive">
          <AlertTitle>The history has problems</AlertTitle>
          <AlertDescription>
            Someone may have changed the database directly. Do not rely on the versions named here until this is
            explained.
          </AlertDescription>
        </Alert>
      )}
      {warning && (
        <Alert variant="destructive">
          <AlertDescription>{warning}</AlertDescription>
        </Alert>
      )}
      <div className="text-sm">
        <p>{entries} entries checked. Newest entry:</p>
        <p className="font-mono wrap-anywhere">{`${entries}:${headHash}`}</p>
      </div>
      {problems.length > 0 && (
        <ul aria-label="Problems" className="flex list-disc flex-col gap-1 pl-5 wrap-anywhere">
          {problems.slice(0, SHOWN_PROBLEMS).map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
          {problems.length > SHOWN_PROBLEMS && <li>And {problems.length - SHOWN_PROBLEMS} more.</li>}
        </ul>
      )}
      <Proofs proofs={proofs} isOn={timestampUrl.value !== null || env().BLOCKCHAIN_ANCHORING !== "off"} />
      <section aria-labelledby="settings" className="flex flex-col gap-3">
        <h2 id="settings" className="text-lg font-semibold">
          Trusted certificates and settings
        </h2>
        <TrustedCertificates inForce={signers} stored={stored.trustedSigners} />
        <SettingsChanges changes={changes} />
      </section>
    </div>
  );
}
