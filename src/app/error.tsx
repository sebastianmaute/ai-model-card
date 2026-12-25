"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage() {
  return (
    <main className="flex flex-col items-center gap-3 py-10 text-center">
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p className="text-muted-foreground">Please try again. If it keeps happening, tell your administrator.</p>
      <Button onClick={() => window.location.reload()}>Reload the page</Button>
    </main>
  );
}
