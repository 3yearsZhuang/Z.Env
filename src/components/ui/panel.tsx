import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/* 玻璃卡片：半透明底 + 斜向高光渐变 + 细亮描边 + 柔光阴影（参考页 .card 的质感）。 */
const panelVariants = cva(
  "block border backdrop-blur-[14px] backdrop-saturate-[1.25] transition-[border-color,box-shadow] duration-300",
  {
    variants: {
      variant: {
        /** 默认卡片：玻璃底 + 斜向 sheen + 柔光阴影 */
        default:
          "rounded-[var(--r-lg)] border-[var(--panel-border)] bg-[var(--card)] bg-[image:var(--panel-bg)] p-(--pad-card) shadow-[var(--surface-shadow)]",
        /** 次级卡片：不叠外阴影，用于嵌套或密集列表 */
        soft: "rounded-[var(--r-lg)] border-[var(--panel-border)] bg-[var(--card)] bg-[image:var(--panel-bg)] p-(--pad-card)",
        /** 平铺：更薄的玻璃底，用于页面内分组 */
        plain:
          "rounded-[var(--r-lg)] border-[var(--glass-edge)] bg-[var(--surface-2)] p-(--pad-card)",
        /** 描边：透明底 + 玻璃亮边，用于空态或强调区域 */
        outline: "rounded-[var(--r-lg)] border-[var(--glass-edge)] bg-transparent p-(--pad-card)",
        /** 无内边距：内容组件自己控制留白（如表格容器） */
        flush:
          "rounded-[var(--r-lg)] border-[var(--panel-border)] bg-[var(--card)] bg-[image:var(--panel-bg)] shadow-[var(--surface-shadow)]",
      },
      spacing: {
        /** 面板之间的标准垂直间距，直接由组件保证，避免各处手写 margin */
        default: "mb-(--gap-block)",
        none: "mb-0",
      },
    },
    defaultVariants: {
      variant: "default",
      spacing: "default",
    },
  },
);

function Panel({
  className,
  variant,
  spacing,
  ...props
}: React.ComponentProps<"section"> & VariantProps<typeof panelVariants>) {
  return (
    <section
      data-slot="panel"
      data-variant={variant ?? "default"}
      className={cn(panelVariants({ variant, spacing }), className)}
      {...props}
    />
  );
}

/** 面板标题：统一字号/字重/下边距。 */
function PanelTitle({ className, ...props }: React.ComponentProps<"h3">) {
  return (
    <h3
      data-slot="panel-title"
      className={cn(
        "mb-(--gap-block) text-[length:var(--mx-text-headline2)] leading-snug font-[600] tracking-(--tracking-lg) text-[var(--foreground)]",
        className,
      )}
      {...props}
    />
  );
}

/** 面板内的说明文字。 */
function PanelDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="panel-description"
      className={cn("text-[length:var(--fs-base)] text-[var(--muted-foreground)]", className)}
      {...props}
    />
  );
}

export { Panel, PanelTitle, PanelDescription, panelVariants };
