"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { loadPage } from "@/lib/load-page";

export function SignOutButton() {
  const [hasFailed, setHasFailed] = useState(false);

  async function signOut() {
    try {
      const { error } = await authClient.signOut();
      if (!error) return loadPage("/login");
    } catch {
      // Without a connection, nothing was signed out either.
    }
    setHasFailed(true);
  }

  return (
    <div className="flex items-center gap-2">
      {hasFailed && (
        <span role="alert" className="text-sm text-destructive">
          Signing out failed. You are still signed in.
        </span>
      )}
      <Button variant="outline" size="sm" onClick={signOut}>
        Sign out
      </Button>
    </div>
  );
}
