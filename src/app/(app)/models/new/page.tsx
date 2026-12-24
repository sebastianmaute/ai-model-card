import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { canManage } from "@/domain/lifecycle";
import { requireActor } from "@/lib/actor";
import { eligibleOwners } from "@/services/queries";
import { NewModelForm } from "./new-model-form";

export const metadata: Metadata = { title: "New model" };

export default async function NewModelPage() {
  const actor = await requireActor();
  if (!canManage(actor, actor.id)) notFound();
  // Model owners can only create models of their own, so they get no choice.
  const owners = actor.role === "admin" ? await eligibleOwners(getDb()) : [];
  return (
    <div className="flex max-w-md flex-col gap-6">
      <h1 className="text-2xl font-semibold">New model</h1>
      <NewModelForm actorId={actor.id} owners={owners} />
    </div>
  );
}
