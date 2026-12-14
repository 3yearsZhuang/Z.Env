import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** 页头只保留页面名、必要的上下文和本页操作。 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("page-header", className)}>
      <div className="page-header-main">
        <h1 className="page-header-title">{title}</h1>
        {description && <div className="page-header-desc">{description}</div>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </header>
  );
}
