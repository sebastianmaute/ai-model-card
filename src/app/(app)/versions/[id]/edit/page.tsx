import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CardForm } from "@/components/card-form";
import { getDb } from "@/db/client";
import { canManage } from "@/domain/lifecycle";
import { requireActor } from "@/lib/actor";
import { versionTitle } from "@/lib/page-titles";
import { orNotFound } from "@/lib/pages";
import { getVersion } from "@/services/registry";

export async function generateMetadata({ params }: PageProps<"/versions/[id]/edit">): Promise<Metadata> {
  await requireActor();
  return { title: await versionTitle((await params).id, (name) => `Edit ${name}`) };
}

export default async function EditCardPage({ params }: PageProps<"/versions/[id]/edit">) {
  const actor = await requireActor();
  const { id } = await params;
  const version = await orNotFound(getVersion(getDb(), id));
  if (!canManage(actor, version.model.ownerId)) notFound();
  if (version.status !== "draft") redirect(`/versions/${id}`);
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-semibold">
        Edit {version.model.name} {version.label}
      </h1>
      <CardForm
        versionId={id}
        card={version.card}
        details={version.details}
        risk={version.risk}
        revision={version.revision}
      />
    </div>
  );
}
