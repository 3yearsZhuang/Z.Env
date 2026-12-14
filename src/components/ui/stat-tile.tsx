import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface StatTileProps {
  /** 指标名，如「CPU」「缓存占用」。 */
  label: ReactNode;
  /** 主数值。数字自动启用 tabular-nums，避免跳动时抖位。 */
  value: ReactNode;
  /** 数值单位，单独一行小字排布（GB、% 等）。 */
  unit?: ReactNode;
  /** 副信息：采样次数、占比说明等。 */
  hint?: ReactNode;
  icon?: ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
  /** 右侧附加（环形进度、趋势图等）。 */
  aside?: ReactNode;
  /** 强调态：用于「当前选中」或需要突出的指标。 */
  accent?: boolean;
  className?: string;
}

export function StatTile({
  label,
  value,
  unit,
  hint,
  icon: Icon,
  aside,
  accent,
  className,
}: StatTileProps) {
  return (
    <div className={cn("stat-tile", accent && "stat-tile-accent", className)}>
      <div className="stat-tile-head">
        <span className="stat-tile-label">
          {Icon && <Icon size={14} aria-hidden={true} />}
          {label}
        </span>
        {aside && <div className="stat-tile-aside">{aside}</div>}
      </div>
      <div className="stat-tile-value">
        <span className="stat-tile-number">{value}</span>
        {unit && <span className="stat-tile-unit">{unit}</span>}
      </div>
      {hint && <div className="stat-tile-hint">{hint}</div>}
    </div>
  );
}

export interface DataRowProps {
  /** 行首图标/徽标。 */
  leading?: ReactNode;
  /** 主标题。 */
  title: ReactNode;
  /** 标题后的状态徽签。 */
  badge?: ReactNode;
  /** 副标题（路径、来源、说明）。 */
  subtitle?: ReactNode;
  /** 行尾操作。 */
  trailing?: ReactNode;
  /** 当前选中/激活态。 */
  active?: boolean;
  /** 作为按钮时的点击处理。传了它就渲染成 button，保证键盘可达。 */
  onClick?: () => void;
  className?: string;
}

export function DataRow({
  leading,
  title,
  badge,
  subtitle,
  trailing,
  active,
  onClick,
  className,
}: DataRowProps) {
  const content = (
    <>
      {leading && <span className="data-row-leading">{leading}</span>}
      <span className="data-row-body">
        <span className="data-row-titlerow">
          <span className="data-row-title">{title}</span>
          {badge}
        </span>
        {subtitle && <span className="data-row-subtitle">{subtitle}</span>}
      </span>
      {trailing && <span className="data-row-trailing">{trailing}</span>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={cn("data-row", "data-row-button", active && "data-row-active", className)}
        onClick={onClick}
        aria-pressed={active || undefined}
      >
        {content}
      </button>
    );
  }

  return <div className={cn("data-row", active && "data-row-active", className)}>{content}</div>;
}
