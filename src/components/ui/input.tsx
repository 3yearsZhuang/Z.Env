import * as React from "react";
import { cn } from "@/lib/utils";

/*
 * 玻璃输入框：半透明底 + 内高光描边，聚焦时主色描边并叠加柔光；
 * 不再使用实色白底和发光外环。
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full min-w-0 rounded-[var(--r-md)] border-2 border-transparent bg-[var(--field-bg)] px-[var(--gap-grid)] py-(--gap-micro) text-[length:var(--fs-base)] text-[var(--foreground)] shadow-[inset_0_1px_0_var(--glass-edge)] backdrop-blur-[10px] transition-[background-color,border-color,box-shadow] duration-200 outline-none",
        "placeholder:text-[var(--muted-foreground)]",
        "hover:bg-[var(--surface-2)]",
        "focus-visible:border-[var(--primary)] focus-visible:bg-[var(--field-focus-bg)] focus-visible:shadow-[0_0_0_3px_var(--glow-primary)]",
        "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        "file:mr-2 file:inline-flex file:h-7 file:items-center file:rounded-[var(--r-xs)] file:border-0 file:bg-[var(--surface-3)] file:px-2 file:text-[length:var(--fs-sm)] file:font-[400] file:text-[var(--foreground)]",
        "aria-invalid:border-[var(--destructive)]",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
