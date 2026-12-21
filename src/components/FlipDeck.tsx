import { Children, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { clamp, motionEnabled } from "../lib/motion";
import "./FlipDeck.css";

interface Props {
  children: ReactNode;
  className?: string;
  label?: string;
}

const THRESHOLD = 6;

/**
 * 滑动切卡：横向拖动时当前卡绕 Y 轴 360° 金属翻转，中段（90°–270°）露出磁条卡背，
 * 投影是独立元素，不参与翻转、保持静止。移动超过阈值才开始拖动，不影响卡片内按钮点击。
 */
export default function FlipDeck({ children, className = "", label }: Props) {
  const items = Children.toArray(children);
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState(0);
  const [dragging, setDragging] = useState(false);
  const origin = useRef<{ x: number; width: number } | null>(null);
  const active = useRef(false);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (!motionEnabled() || items.length < 2) return;
    origin.current = {
      x: event.clientX,
      width: event.currentTarget.getBoundingClientRect().width || 1,
    };
    active.current = false;
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const from = origin.current;
    if (!from) return;
    const dx = event.clientX - from.x;
    if (!active.current) {
      if (Math.abs(dx) < THRESHOLD) return;
      active.current = true;
      setDragging(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }
    setDrag(clamp(dx / from.width, -1, 1));
  }
  function up() {
    if (!origin.current) return;
    origin.current = null;
    if (!active.current) return;
    active.current = false;
    const step = Math.abs(drag) > 0.2 ? Math.sign(drag) : 0;
    setIndex((current) => clamp(current - step, 0, items.length - 1));
    setDrag(0);
    setDragging(false);
  }

  return (
    <div
      className={`flip-deck ${className}`}
      role="group"
      aria-label={label}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      <div className="flip-shadow" aria-hidden="true" />
      {items.map((child, i) => {
        const offset = i - index + drag;
        return (
          <div
            key={i}
            className="flip-card"
            data-far={Math.abs(offset) > 1.001 ? "true" : "false"}
            style={{
              transform: `translateX(${offset * 100}%) rotateY(${offset * 360}deg)`,
              transition: dragging ? "none" : undefined,
            }}
          >
            <div className="flip-front">{child}</div>
            <div className="flip-back" aria-hidden="true">
              <span className="flip-stripe" />
            </div>
          </div>
        );
      })}
    </div>
  );
}
