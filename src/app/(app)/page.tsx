import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { RegistryFilters } from "@/components/registry-filters";
import { RegistryTable } from "@/components/registry-table";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db/client";
import { canManage } from "@/domain/lifecycle";
import { requireActor } from "@/lib/actor";
import { todayUtc } from "@/lib/dates";
import { parseRegistryParams, registryHref } from "@/lib/registry-params";
import { PAGE_SIZE, search, type RegistryFilter } from "@/services/queries";

function Pagination({ filter, total }: { filter: RegistryFilter; total: number }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
      <span>
        {total} {total === 1 ? "version" : "versions"}, page {filter.page} of {pages}
      </span>
      {filter.page > 1 && (
        <Link href={registryHref({ ...filter, page: filter.page - 1 })} className="text-primary underline">
          Previous page
        </Link>
      )}
      {filter.page < pages && (
        <Link href={registryHref({ ...filter, page: filter.page + 1 })} className="text-primary underline">
          Next page
        </Link>
      )}
    </nav>
  );
}

export default async function RegistryPage({ searchParams }: PageProps<"/">) {
  const actor = await requireActor();
  const filter = parseRegistryParams(await searchParams);
  const { rows, total } = await search(getDb(), filter, todayUtc());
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
          <Pagination filter={filter} total={total} />
        </>
      )}
    </div>
  );
}
