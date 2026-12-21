import { useEffect, useState } from "react";

/** 动效统一曲线：弹簧略带过冲，用于弹层与卡片归位。 */
export const SPRING = "cubic-bezier(0.22, 1.28, 0.36, 1)";
export const EASE_OUT = "cubic-bezier(0.16, 1, 0.3, 1)";

export function motionEnabled() {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches !== true;
}

export function useMotionEnabled() {
  const [on, setOn] = useState(motionEnabled);
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const update = () => setOn(!media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  return on;
}

export function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

export function wait(ms: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, ms));
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
