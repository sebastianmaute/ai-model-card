import { AppNav } from "@/components/app-nav";
import { requireActor } from "@/lib/actor";
import { VERSION } from "@/lib/version";

/** Everything except the login page. Pages still check the user themselves. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const actor = await requireActor();
  return (
    <>
      <AppNav role={actor.role} />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
      {/* Not on the login page, because strangers could look up what is wrong with an old version. */}
      <footer className="mx-auto w-full max-w-7xl px-4 py-4 text-xs text-muted-foreground">Model Card Registry {VERSION}</footer>
    </>
  );
}
