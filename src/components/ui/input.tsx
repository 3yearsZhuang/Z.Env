import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-[var(--r-md)] border border-[var(--control-border)] bg-[var(--card)] px-(--gap-grid) py-(--gap-micro) text-[length:var(--fs-base)] text-[var(--foreground)] transition-colors outline-none",
        "placeholder:text-[var(--muted-foreground)]",
        "hover:border-[color-mix(in_srgb,var(--border)_60%,var(--foreground)_12%)]",
        "focus-visible:border-[var(--primary)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[color-mix(in_srgb,var(--primary)_28%,transparent)]",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-[length:var(--fs-sm)] file:font-[400] file:text-[var(--foreground)]",
        "aria-invalid:border-[var(--destructive)] aria-invalid:outline-[color-mix(in_srgb,var(--destructive)_25%,transparent)]",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
