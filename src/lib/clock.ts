import { useEffect, useState, useSyncExternalStore } from "react";

const KEY = "zenv-clock-collapsed";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** 收起后大时钟离开当前页、缩成标题旁的小读数；偏好跨重载保留。 */
export function setClockCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(KEY, collapsed ? "1" : "0");
  } catch {
    /* 隐私模式下仅本次生效 */
  }
  for (const listener of listeners) listener();
}

export function useClockCollapsed() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => false,
  );
}

/** 每分钟对齐整点更新；窗口隐藏时停表，恢复可见时重新对时。 */
export function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    function sync() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(sync, 60000 - (current.getTime() % 60000));
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return now;
}

export function clockLabel(now: Date) {
  return now.toTimeString().slice(0, 5);
}
