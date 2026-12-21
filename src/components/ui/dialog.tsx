import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { cn } from "../../lib/utils";
import { clamp } from "../../lib/motion";

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

let depthCount = 0;

/** 只在弹层真正打开时挂载：背景同步缩放 0.92× 并压暗 34%（motion.css 的 html.depth-open）。 */
function DepthBackdrop() {
  React.useEffect(() => {
    depthCount += 1;
    document.documentElement.classList.add("depth-open");
    return () => {
      depthCount -= 1;
      if (depthCount <= 0) {
        depthCount = 0;
        document.documentElement.classList.remove("depth-open");
      }
    };
  }, []);
  return null;
}

/** 玻璃对话框：半透明底 + 背景模糊 + 玻璃亮边与辉光阴影；底部弹簧升起，可下拽回弹或关闭。 */
function DialogContent({
  className,
  children,
  showClose = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showClose?: boolean;
}) {
  const content = React.useRef<HTMLDivElement>(null);
  const close = React.useRef<HTMLButtonElement>(null);
  const origin = React.useRef<{ y: number } | null>(null);

  function down(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, a, input, textarea, select, [role='slider'], [role='tablist']"))
      return;
    // 触屏只允许从弹层顶部 56px 起手，避免抢走内容区的滚动。
    if (event.pointerType === "touch") {
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientY - box.top > 56) return;
    }
    origin.current = { y: event.clientY };
    event.currentTarget.dataset.dragging = "true";
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  function move(event: React.PointerEvent<HTMLDivElement>) {
    if (!origin.current) return;
    const dy = clamp(event.clientY - origin.current.y, 0, 400);
    event.currentTarget.style.setProperty("--depth-y", `${dy}px`);
  }
  function up(event: React.PointerEvent<HTMLDivElement>) {
    if (!origin.current) return;
    origin.current = null;
    const dy = Number.parseFloat(event.currentTarget.style.getPropertyValue("--depth-y") || "0");
    event.currentTarget.dataset.dragging = "false";
    if (dy > 140) close.current?.click();
    // 松手后 1:1 归零，由 CSS 弹簧曲线回弹。
    event.currentTarget.style.setProperty("--depth-y", "0px");
  }

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-shade fixed inset-0 z-50" />
      <DialogPrimitive.Content
        ref={content}
        data-slot="dialog-content"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className={cn(
          "fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 outline-none",
          // 头尾固定、只滚内容区：整窗 overflow-y-auto 会把「取消/保存」一起滚出视野
          "flex max-h-[88vh] w-[420px] max-w-[92vw] flex-col overflow-hidden rounded-[var(--r-dialog)]",
          "border border-[var(--panel-border)] bg-[var(--popover)] text-[var(--popover-foreground)] shadow-[var(--popover-shadow)] backdrop-blur-[24px] backdrop-saturate-[1.3]",
          className,
        )}
        {...props}
      >
        <DepthBackdrop />
        {children}
        {showClose ? (
          <DialogPrimitive.Close
            ref={close}
            aria-label="关闭"
            className="absolute top-4 right-4 grid size-8 place-items-center rounded-full border border-transparent text-[var(--muted-foreground)] transition-[background-color,border-color,color,transform] outline-none hover:border-[var(--glass-edge)] hover:bg-[var(--glass)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color-mix(in_srgb,var(--primary)_65%,white)] active:scale-95"
          >
            <X size={16} />
          </DialogPrimitive.Close>
        ) : (
          // 无关闭按钮的弹层仍保留一个隐藏出口，供下拽手势触发关闭。
          <DialogPrimitive.Close ref={close} className="hidden" aria-hidden="true" tabIndex={-1} />
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn(
        "text-[length:var(--mx-text-headline1)] leading-tight font-[600] tracking-(--tracking-xl)",
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      className={cn(
        "text-[length:var(--fs-base)] leading-relaxed text-[var(--muted-foreground)]",
        className,
      )}
      {...props}
    />
  );
}

export { Dialog, DialogTrigger, DialogClose, DialogContent, DialogTitle, DialogDescription };
