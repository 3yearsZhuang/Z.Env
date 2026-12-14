import { useId } from "react";

function Glint({ x, y, size, color }: { x: number; y: number; size: number; color: string }) {
  return (
    <path
      transform={`translate(${x} ${y}) scale(${size / 10})`}
      fill={color}
      d="M0-10Q1-1 9 0Q1 1 0 10Q-1 1-9 0Q-1-1 0-10"
    />
  );
}

// 内圈用真实内存占比绘制。轨道与刻度没有动画，低频更新时仍能直接读数。
export default function OverviewDial({ percent, onOpen }: { percent: number; onOpen: () => void }) {
  const id = useId();
  const value = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null;
  const angle = ((value ?? 0) / 100) * 2 * Math.PI;
  return (
    <button
      className="overview-dial"
      title="查看内存趋势"
      aria-label={
        value === null ? "内存占用未知，查看趋势" : `内存占用 ${Math.round(value)}%，查看趋势`
      }
      onClick={onOpen}
    >
      <svg viewBox="0 0 300 200" aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" y1="1" x2="1" y2="0">
            <stop stopColor="#a78cff" />
            <stop offset=".48" stopColor="#8061f5" />
            <stop offset="1" stopColor="#e88eca" />
          </linearGradient>
        </defs>
        <g fill="none" stroke="currentColor" strokeWidth=".9">
          <ellipse
            cx="150"
            cy="100"
            rx="143"
            ry="36"
            transform="rotate(23 150 100)"
            opacity=".28"
          />
          <ellipse
            cx="150"
            cy="100"
            rx="148"
            ry="34"
            transform="rotate(-21 150 100)"
            opacity=".52"
          />
          <circle cx="150" cy="100" r="92" opacity=".38" />
        </g>
        <circle cx="150" cy="100" r="79" fill="var(--dial-face)" />
        <g fill="none" stroke="currentColor">
          <circle
            cx="150"
            cy="100"
            r="85"
            strokeWidth="4"
            pathLength="120"
            strokeDasharray=".28 1.72"
            opacity=".77"
          />
          <circle
            cx="150"
            cy="100"
            r="85"
            strokeWidth="8"
            pathLength="120"
            strokeDasharray=".36 9.64"
            opacity=".63"
          />
          <circle cx="150" cy="100" r="74" strokeWidth="9" stroke="var(--dial-track)" />
          {value !== null && value > 0 && (
            <circle
              cx="150"
              cy="100"
              r="74"
              pathLength="100"
              strokeWidth="9"
              stroke={`url(#${id})`}
              strokeDasharray={`${value} 100`}
              strokeLinecap="round"
              transform="rotate(-90 150 100)"
            />
          )}
        </g>
        {value !== null && value > 0 && (
          <circle
            cx={150 + Math.sin(angle) * 74}
            cy={100 - Math.cos(angle) * 74}
            r="4.5"
            fill="white"
            stroke="currentColor"
            strokeWidth="2"
          />
        )}
        <Glint x={79} y={39} size={15} color="currentColor" />
        <Glint x={229} y={137} size={13} color="#ea8dc9" />
        <Glint x={35} y={145} size={10} color="#efa3d2" />
        <Glint x={269} y={53} size={9} color="currentColor" />
        <Glint x={38} y={72} size={5} color="currentColor" />
        <g fill="currentColor">
          <circle cx="217" cy="37" r="3" />
          <circle cx="61" cy="127" r="3" />
          <circle cx="246" cy="146" r="2" />
        </g>
      </svg>
      <span className="dial-reading" aria-hidden="true">
        <strong>
          {value === null ? "—" : Math.round(value)}
          {value !== null && <small>%</small>}
        </strong>
        内存占用
      </span>
    </button>
  );
}
