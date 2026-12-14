"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import * as SwitchPrimitive from "@radix-ui/react-switch";

function Switch({
  className,
  size = "default",
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  size?: "sm" | "default";
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        // 开关规格对齐 iOS/macOS：轨道 34×20，thumb 16，内描边 2px。
        // 原先用 dark:bg-input/80（几乎全黑）配 dark:bg-foreground（纯白）thumb，
        // 关闭态在深色底上像一颗孤立的白点——这是本页最扎眼的一处。
        "peer group/switch inline-flex shrink-0 items-center rounded-full p-0.5 shadow-[inset_0_0_0_1px_var(--border)] transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--ring)]/50 disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-5 data-[size=default]:w-[34px] data-[size=sm]:h-4 data-[size=sm]:w-7 data-[state=checked]:bg-[var(--primary)] data-[state=unchecked]:bg-[var(--surface-3)]",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          // 滑块：关闭态用中性灰（不是纯白），开启态才是白——纯白滑块在深色底上过于抢眼
          "pointer-events-none block rounded-full bg-[var(--muted-foreground)] shadow-sm ring-0 transition-transform group-data-[size=default]/switch:size-3.5 group-data-[size=sm]/switch:size-3 data-[state=checked]:translate-x-[calc(100%+2px)] data-[state=checked]:bg-[var(--primary-foreground)] data-[state=unchecked]:translate-x-0",
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
