// Adapted from AI PM Cockpit 1.23.1, src/app/empty-state.tsx.
import type { ReactNode } from "react";

type EmptyStateProps = Readonly<{
  title: string;
  description?: string;
  /** For example a shadcn/ui button. */
  action?: ReactNode;
}>;

/** Shown in place of a list without entries, so that it does not look broken. */
export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 py-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}
