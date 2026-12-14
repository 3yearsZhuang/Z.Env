import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The shared clock area owns the single page title. These are page-local controls only. */
export function PageHeader({
  description,
  actions,
  className,
}: {
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  if (!description && !actions) return null;
  return (
    <div className={cn("workspace-page-actions", className)}>
      {description && <div className="page-header-desc">{description}</div>}
      {actions && <div className="page-header-actions">{actions}</div>}
    </div>
  );
}
