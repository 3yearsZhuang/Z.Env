import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "@radix-ui/react-slot";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-(--gap-micro) overflow-hidden rounded-[var(--r-xs)] border border-transparent px-(--gap-tight) py-0.5 text-[length:var(--fs-sm)] font-[400] whitespace-nowrap tabular-nums transition-colors [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-[var(--primary)] text-[var(--primary-foreground)]",
        secondary: "bg-[var(--surface-3)] text-[var(--foreground)]",
        muted: "bg-[var(--surface-2)] text-[var(--muted-foreground)]",
        success: "bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-[var(--success)]",
        warning: "bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] text-[var(--warning)]",
        danger: "bg-[var(--destructive-soft)] text-[var(--destructive)]",
        outline: "border-[var(--border)] bg-transparent text-[var(--muted-foreground)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
