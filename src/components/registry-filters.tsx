"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Field, SelectField } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ORIGIN_LABELS, RISK_LABELS, STATUS_LABELS } from "@/lib/labels";
import { registryHref } from "@/lib/registry-params";
import type { RegistryFilter } from "@/domain/registry-filter";

const STATUS_OPTIONS = { ...STATUS_LABELS, all: "All" };
const RISK_OPTIONS = { any: "Any", ...RISK_LABELS };
const FINDINGS_OPTIONS = {
  any: "Any",
  unanswered: "Unanswered serious findings",
  affected: "Known vulnerabilities",
};
const ORIGIN_OPTIONS = { any: "Any", ...ORIGIN_LABELS };

/** Filters are kept in the address, so that a view can be reloaded and shared. */
export function RegistryFilters({ filter }: { filter: RegistryFilter }) {
  const router = useRouter();
  const [status, setStatus] = useState(filter.status);
  const [risk, setRisk] = useState<keyof typeof RISK_OPTIONS>(filter.risk ?? "any");
  const [origin, setOrigin] = useState<keyof typeof ORIGIN_OPTIONS>(filter.origin ?? "any");
  const [findings, setFindings] = useState<keyof typeof FINDINGS_OPTIONS>(filter.findings ?? "any");

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get("text")).trim();
    router.push(
      registryHref({
        text,
        status,
        risk: risk === "any" ? null : risk,
        origin: origin === "any" ? null : origin,
        findings: findings === "any" ? null : findings,
        page: 1,
      }),
    );
  }

  return (
    <form role="search" onSubmit={apply} className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      <Field label="Search">
        {(control) => (
          <Input
            {...control}
            name="text"
            type="search"
            defaultValue={filter.text}
            placeholder="Model, owner or provider"
            className="bg-card"
          />
        )}
      </Field>
      <SelectField label="Status" value={status} options={STATUS_OPTIONS} onChange={setStatus} />
      <SelectField label="Risk" value={risk} options={RISK_OPTIONS} onChange={setRisk} />
      <SelectField label="Origin" value={origin} options={ORIGIN_OPTIONS} onChange={setOrigin} />
      <SelectField label="Vulnerabilities" value={findings} options={FINDINGS_OPTIONS} onChange={setFindings} />
      <div className="flex gap-2">
        <Button type="submit">Apply</Button>
        <Button asChild variant="outline">
          <Link href="/">Reset</Link>
        </Button>
      </div>
    </form>
  );
}
