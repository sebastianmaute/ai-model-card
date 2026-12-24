import type { Metadata } from "next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/actor";
import { orNotFound } from "@/lib/pages";
import { integrityReport } from "@/services/integrity";

export const metadata: Metadata = { title: "Integrity" };

const SHOWN_PROBLEMS = 100;

export default async function IntegrityPage() {
  const actor = await requireActor();
  const { entries, headHash, problems } = await orNotFound(integrityReport(getDb(), actor));
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-semibold">Integrity</h1>
      <p>
        Every history entry contains a hash of the entry before it. This page recalculates all of them, and checks that
        each version still matches its history.
      </p>
      {problems.length === 0 ? (
        <Alert>
          <AlertTitle>The history is intact</AlertTitle>
          <AlertDescription>No entry was changed or removed, and all versions match.</AlertDescription>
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
      <div className="text-sm">
        <p>{entries} entries checked. Newest hash:</p>
        <p className="font-mono wrap-anywhere">{headHash}</p>
      </div>
      {problems.length > 0 && (
        <ul aria-label="Problems" className="flex list-disc flex-col gap-1 pl-5 wrap-anywhere">
          {problems.slice(0, SHOWN_PROBLEMS).map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
          {problems.length > SHOWN_PROBLEMS && <li>And {problems.length - SHOWN_PROBLEMS} more.</li>}
        </ul>
      )}
    </div>
  );
}
