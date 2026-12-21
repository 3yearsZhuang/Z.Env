import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";
import { Slot } from "@radix-ui/react-slot";

/*
 * 玻璃材质按钮：主按钮为紫→粉渐变 + 内高光 + 辉光阴影，次按钮为玻璃药丸，
 * 悬停提亮、按下微缩（参考页 .tool-btn / .clear-all 的交互质感）。
 */
const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-(--gap-tight) font-medium whitespace-nowrap backdrop-blur-[12px] transition-[background-color,color,border-color,box-shadow,filter,transform] duration-200 outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color-mix(in_srgb,var(--primary)_65%,white)] active:enabled:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[image:var(--action-fill)] font-[600] text-[var(--action-ink)] shadow-[var(--action-shadow)] enabled:hover:brightness-110 enabled:hover:saturate-110",
        secondary:
          "border border-[var(--glass-edge)] bg-[var(--glass)] text-[var(--foreground)] shadow-[var(--surface-shadow-sm)] enabled:hover:bg-[var(--surface-2)]",
        outline:
          "border border-[var(--glass-edge)] bg-[var(--glass)] text-[var(--foreground)] shadow-[var(--surface-shadow-sm)] enabled:hover:border-[color-mix(in_srgb,var(--primary)_50%,var(--glass-edge))] enabled:hover:bg-[var(--surface-2)]",
        ghost:
          "bg-transparent text-[var(--muted-foreground)] backdrop-blur-none enabled:hover:bg-[var(--surface-2)] enabled:hover:text-[var(--foreground)]",
        danger:
          "border border-[color-mix(in_srgb,var(--destructive)_30%,transparent)] bg-[color-mix(in_srgb,var(--destructive)_12%,transparent)] text-[var(--destructive)] enabled:hover:bg-[color-mix(in_srgb,var(--destructive)_20%,transparent)]",
        link: "bg-transparent text-[var(--primary)] underline-offset-4 backdrop-blur-none enabled:hover:underline",
      },
      size: {
        default: "h-9 gap-(--gap-tight) rounded-[var(--r-md)] px-4 text-[length:var(--fs-md)]",
        xs: "h-7 gap-(--gap-micro) rounded-[var(--r-sm)] px-2.5 text-[length:var(--fs-sm)]",
        sm: "h-8 gap-(--gap-tight) rounded-[var(--r-md)] px-3 text-[length:var(--fs-base)]",
        lg: "h-11 gap-(--gap-tight) rounded-[var(--r-lg)] px-5 text-[length:var(--fs-md)]",
        icon: "size-9 rounded-[var(--r-md)]",
        "icon-xs": "size-7 rounded-[var(--r-sm)]",
        "icon-sm": "size-8 rounded-[var(--r-md)]",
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
