import { AppNav } from "@/components/app-nav";
import { requireActor } from "@/lib/actor";

/** Everything except the login page. Pages still check the user themselves. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const actor = await requireActor();
  return (
    <>
      <AppNav role={actor.role} />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
    </>
  );
}
