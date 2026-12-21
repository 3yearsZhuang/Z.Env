import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn(
        "animate-pulse rounded-[var(--r-sm)] border border-[var(--glass-edge)] bg-[var(--glass)]",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
