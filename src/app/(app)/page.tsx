import { requireActor } from "@/lib/actor";

export default async function RegistryPage() {
  await requireActor();
  return <h1 className="text-2xl font-semibold">Registry</h1>;
}
