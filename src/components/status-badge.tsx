import { Badge } from "@/components/ui/badge";
import type { Status } from "@/domain/lifecycle";
import { STATUS_LABELS } from "@/lib/labels";

const STYLES: Readonly<Record<Status, string>> = {
  draft: "border-input bg-card text-muted-foreground",
  in_review: "border-notice bg-card text-notice",
  approved: "bg-success text-white",
  rejected: "border-destructive bg-card text-destructive",
  retired: "bg-muted text-muted-foreground",
  expired: "bg-destructive text-white",
};

export function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge data-testid="status" className={STYLES[status]}>
      {STATUS_LABELS[status]}
    </Badge>
  );
}
