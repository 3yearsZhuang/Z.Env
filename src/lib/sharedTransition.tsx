import { createContext, useCallback, useContext, useRef, type ReactNode } from "react";
import { motionEnabled, nextFrame, wait } from "./motion";

interface RunOptions {
  /** 目标页标识，用于在提交后找到 `[data-shared-target="id"]` */
  id: string;
  /** 被点击的共同卡片 */
  source: HTMLElement;
  /** 真正切换页面的回调 */
  commit: () => void;
}

interface SharedTransition {
  run: (options: RunOptions) => void;
}

const Ctx = createContext<SharedTransition | null>(null);

export function useSharedTransition() {
  return useContext(Ctx);
}

/** 给新页面的顶层块打上错峰序号，供 CSS 计算 animation-delay。 */
function staggerIn() {
  const content = document.querySelector("#workspace-content");
  if (!content) return;
  let index = 0;
  for (const child of Array.from(content.children)) {
    const el = child as HTMLElement;
    if (el.hidden) continue;
    el.style.setProperty("--stagger-i", String(Math.min(index++, 8)));
  }
}

/**
 * 共享元素转场：共同卡片原地顺时针旋转 90° 并放大，旧页淡出，
 * 提交切换后卡片继续飞向目标页容器，新页元素错峰淡入。
 */
export function SharedTransitionProvider({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const busy = useRef(false);

  const run = useCallback(async ({ id, source, commit }: RunOptions) => {
    const layer = host.current;
    if (busy.current || !layer || !motionEnabled()) {
      commit();
      return;
    }
    busy.current = true;
    const root = document.documentElement;
    const rect = source.getBoundingClientRect();
    const ghost = source.cloneNode(true) as HTMLElement;
    ghost.classList.add("shared-ghost");
    ghost.setAttribute("aria-hidden", "true");
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    layer.appendChild(ghost);
    root.classList.add("shared-leaving");
    await nextFrame();
    ghost.classList.add("shared-ghost-lift");
    await wait(200);
    commit();
    await nextFrame();
    await nextFrame();
    root.classList.remove("shared-leaving");
    root.classList.add("shared-entering");
    staggerIn();
    const target = document.querySelector<HTMLElement>(`[data-shared-target="${id}"]`);
    if (target) {
      const box = target.getBoundingClientRect();
      ghost.style.left = `${box.left}px`;
      ghost.style.top = `${box.top}px`;
      ghost.style.width = `${box.width}px`;
      ghost.style.height = `${box.height}px`;
    }
    ghost.classList.add("shared-ghost-settle");
    await wait(280);
    ghost.remove();
    root.classList.remove("shared-entering");
    busy.current = false;
  }, []);

  return (
    <Ctx.Provider value={{ run }}>
      {children}
      <div className="shared-host" ref={host} aria-hidden="true" />
    </Ctx.Provider>
  );
}
