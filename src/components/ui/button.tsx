import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "@radix-ui/react-slot";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-(--gap-tight) whitespace-nowrap border border-transparent font-medium transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--primary)] text-[var(--primary-foreground)] hover:bg-[var(--primary-strong)] active:brightness-95",
        secondary: "bg-[var(--surface-2)] text-[var(--foreground)] hover:bg-[var(--surface-3)]",
        outline:
          "border-[var(--control-border)] bg-[var(--card)] text-[var(--foreground)] hover:bg-[var(--surface-2)] hover:text-[var(--foreground)]",
        ghost:
          "bg-transparent text-[var(--muted-foreground)] hover:bg-[var(--surface-2)] hover:text-[var(--foreground)]",
        danger: "bg-transparent text-[var(--destructive)] hover:bg-[var(--destructive-soft)]",
        link: "bg-transparent text-[var(--primary)] underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 rounded-[var(--r-md)] px-(--gap-block) text-[length:var(--fs-base)]",
        xs: "h-7 gap-(--gap-micro) rounded-[var(--r-sm)] px-(--gap-grid) text-[length:var(--fs-sm)]",
        sm: "h-8 gap-(--gap-tight) rounded-[var(--r-md)] px-(--gap-grid) text-[length:var(--fs-sm)]",
        lg: "h-11 rounded-[var(--r-lg)] px-(--pad-card) text-[length:var(--fs-base)]",
        icon: "size-9 rounded-[var(--r-md)]",
        "icon-xs": "size-7 rounded-[var(--r-sm)]",
        "icon-sm": "size-8 rounded-[var(--r-sm)]",
        "icon-lg": "size-10 rounded-[var(--r-md)]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
