import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";
import { RegistryTable } from "@/components/registry-table";
import { getDb } from "@/db/client";
import { requireActor } from "@/lib/actor";
import { orNotFound } from "@/lib/pages";
import { summaryOptions } from "@/lib/summary-options";
import { reviewQueue } from "@/services/queries";

export const metadata: Metadata = { title: "Review queue" };

export default async function ReviewPage() {
  const actor = await requireActor();
  const rows = await orNotFound(reviewQueue(getDb(), actor, summaryOptions()));
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">Review queue</h1>
      {rows.length === 0 ? (
        <EmptyState title="No versions are waiting for a decision." />
      ) : (
        <RegistryTable label="Versions in review" rows={rows} />
      )}
    </div>
  );
}
