import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const panelVariants = cva("block", {
  variants: {
    variant: {
      /** 默认卡片：实底 + 柔和阴影，用于绝大多数内容块 */
      default:
        "rounded-[var(--r-lg)] bg-[var(--card)] p-(--pad-card) shadow-[var(--surface-shadow)]",
      /** 次级卡片：更浅的阴影，用于嵌套或密集列表 */
      soft: "rounded-[var(--r-lg)] bg-[var(--card)] p-(--pad-card) shadow-[var(--surface-shadow-sm)]",
      /** 平铺：无阴影，用于页面内分组 */
      plain: "rounded-[var(--r-lg)] bg-[var(--surface-2)] p-(--pad-card)",
      /** 描边：透明底 + 细边，用于空态或强调区域 */
      outline: "rounded-[var(--r-lg)] border border-[var(--border)] bg-transparent p-(--pad-card)",
      /** 无内边距：内容组件自己控制留白（如表格容器） */
      flush: "rounded-[var(--r-lg)] bg-[var(--card)] shadow-[var(--surface-shadow)]",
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
});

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

/** 面板标题：统一字号/字重/下边距，替代散落的 panel-title 手写样式 */
function PanelTitle({ className, ...props }: React.ComponentProps<"h3">) {
  return (
    <h3
      data-slot="panel-title"
      className={cn(
        "mb-(--gap-block) font-[600] text-[length:var(--fs-lg)] text-[var(--foreground)]",
        className,
      )}
      {...props}
    />
  );
}

/** 面板内的说明文字 */
function PanelDescription({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      data-slot="panel-description"
      className={cn("text-[length:var(--fs-sm)] text-[var(--muted-foreground)]", className)}
      {...props}
    />
  );
}

export { Panel, PanelTitle, PanelDescription, panelVariants };
