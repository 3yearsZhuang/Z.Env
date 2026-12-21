import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "@radix-ui/react-slot";

/* 玻璃标签：药丸形，玻璃底 + 细亮描边；主标签用紫色渐变。 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-(--gap-micro) overflow-hidden rounded-[var(--r-pill)] border px-2.5 py-0.5 text-[length:var(--fs-sm)] leading-tight font-[500] whitespace-nowrap tabular-nums transition-colors [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default:
          "border-transparent bg-[image:var(--action-fill)] text-[var(--action-ink)] shadow-[0_2px_8px_-2px_var(--glow-primary)]",
        secondary: "border-[var(--glass-edge)] bg-[var(--glass)] text-[var(--foreground)]",
        muted: "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted-foreground)]",
        success:
          "border-[color-mix(in_srgb,var(--success)_26%,transparent)] bg-[var(--success-soft)] text-[var(--success)]",
        warning:
          "border-[color-mix(in_srgb,var(--warning)_26%,transparent)] bg-[var(--warning-soft)] text-[var(--warning)]",
        danger:
          "border-[color-mix(in_srgb,var(--destructive)_26%,transparent)] bg-[var(--destructive-soft)] text-[var(--destructive)]",
        outline: "border-[var(--glass-edge)] bg-transparent text-[var(--muted-foreground)]",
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
