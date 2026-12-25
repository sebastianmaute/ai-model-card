import Link from "next/link";
import { redirect } from "next/navigation";
import { EmptyState } from "@/components/empty-state";
import { Pagination } from "@/components/pagination";
import { RegistryFilters } from "@/components/registry-filters";
import { RegistryTable } from "@/components/registry-table";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { canManage } from "@/domain/lifecycle";
import { requireActor } from "@/lib/actor";
import { todayUtc } from "@/lib/dates";
import { parseRegistryParams, registryHref } from "@/lib/registry-params";
import { summaryOptions } from "@/lib/summary-options";
import { PAGE_SIZE, search } from "@/services/queries";

export default async function RegistryPage({ searchParams }: PageProps<"/">) {
  const actor = await requireActor();
  const filter = parseRegistryParams(await searchParams);
  const { rows, total } = await search(getDb(), filter, todayUtc(), summaryOptions());
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // For example in an old bookmark. "No models match" would be wrong here.
  if (filter.page > lastPage) redirect(registryHref({ ...filter, page: lastPage }));
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Registry</h1>
        {canManage(actor, actor.id) && (
          <Button asChild>
            <Link href="/models/new">New model</Link>
          </Button>
        )}
      </div>
      {/* The key fills in the form again when the address changes. */}
      <RegistryFilters key={registryHref(filter)} filter={filter} />
      {rows.length === 0 ? (
        <EmptyState title="No models match these filters." description="Only approved versions are shown at first." />
      ) : (
        <>
          <RegistryTable label="Models" rows={rows} />
          <Pagination
            summary={`${total} ${total === 1 ? "version" : "versions"}`}
            total={total}
            pageSize={PAGE_SIZE}
            page={filter.page}
            hrefOf={(page) => registryHref({ ...filter, page })}
          />
        </>
      )}
    </div>
  );
}
