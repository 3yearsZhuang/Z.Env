import { useId, useState } from "react";
import { rate, type Metric, type Sample } from "../lib/resourceHistory";

const TITLES = { cpu: "CPU 使用率", memory: "内存使用率", disk: "磁盘使用率", rx: "网络速率" };
const timeLabel = (ms: number) => new Date(ms).toTimeString().slice(0, 8);
const WIDTH = 1000,
  HEIGHT = 160;
const ticks = [0, 0.25, 0.5, 0.75, 1];

// 以真实时间定位采样。单调的三次贝塞尔段不会画出超过实际峰值的尖峰。
// 缺失读数与长时间停采断开绘制，避免连线冒充连续观测。
function paths(
  series: Sample[],
  key: keyof Sample,
  x: (ms: number) => number,
  y: (v: number) => number,
) {
  let segment = "",
    area = "",
    line = "",
    start = 0,
    end = 0,
    lastTime: number | null = null,
    lastY = 0;
  const finish = () => {
    if (!segment) return;
    line += segment;
    area += `${segment} L${end} ${HEIGHT} H${start} Z`;
  };
  for (const point of series) {
    const value = point[key];
    if (value === null) {
      lastTime = null;
      continue;
    }
    const px = x(point.time),
      py = y(value);
    if (lastTime === null || point.time - lastTime > 15000) {
      finish();
      start = px;
      segment = `M${px} ${py}h0`;
    } else {
      const d = (px - end) * 0.35;
      segment += ` C${end + d} ${lastY} ${px - d} ${py} ${px} ${py}`;
    }
    lastY = py;
    lastTime = point.time;
    end = px;
  }
  finish();
  return { line, area };
}

export default function ResourceChart({ history, metric }: { history: Sample[]; metric: Metric }) {
  const id = useId();
  const [minutes, setMinutes] = useState(1);
  const [cursor, setCursor] = useState<number | null>(null);
  const last = history[history.length - 1];
  const series = history.filter((p) => last.time - p.time <= minutes * 60000);
  const first = series[0];
  const network = metric === "rx";
  const values = series.map((s) => s[metric]).filter((v): v is number => v !== null);
  const peak = Math.max(0, ...values);
  const avg = values.reduce((total, v) => total + v, 0) / Math.max(values.length, 1);
  const maxRate = Math.max(1, peak, ...series.map((s) => s.tx ?? 0));
  const max = network
    ? Math.ceil(maxRate / 4) * 4
    : Math.min(100, Math.max(20, Math.ceil(peak / 20) * 20));
  const span = Math.max(1, last.time - first.time);
  const x = (ms: number) => (WIDTH * (ms - first.time)) / span;
  const y = (v: number) => HEIGHT * (1 - Math.max(0, Math.min(1, v / max)));
  const format = (v: number | null) =>
    v === null ? "—" : network ? rate(v).join(" ") : v.toFixed(1) + "%";
  const selected = series.findIndex((p) => p.time === cursor);
  const index = selected < 0 ? series.length - 1 : selected;
  const point = series[index];
  const visible = cursor !== null;
  const offset = (x(point.time) / WIDTH) * 100;
  const title = TITLES[metric];
  const keys = network ? (["rx", "tx"] as const) : [metric];
  const ready = series.length > 1 && values.length > 1;
  return (
    <div className="history">
      <div className="history-toolbar">
        <div className="history-legend">
          <span className="legend-name">{network ? "下行" : title}</span>
          {network ? (
            <span className="legend-name upload">上行</span>
          ) : (
            values.length > 0 && (
              <>
                <span>
                  平均 <b>{format(avg)}</b>
                </span>
                <span>
                  峰值 <b>{format(peak)}</b>
                </span>
              </>
            )
          )}
        </div>
        <div className="history-period" role="group" aria-label="趋势时间范围">
          {[1, 5].map((n) => (
            <button
              key={n}
              aria-pressed={minutes === n}
              onClick={() => {
                setMinutes(n);
                setCursor(null);
              }}
            >
              {n} 分钟
            </button>
          ))}
        </div>
      </div>
      {ready ? (
        <div className={`history-plot${network ? " network" : ""}`}>
          {ticks.map((t) => (
            <div className="history-grid" key={t} style={{ top: `${100 * t}%` }}>
              <span>
                {network ? rate((1 - t) * max).join(" ") : Math.round((1 - t) * max) + "%"}
              </span>
            </div>
          ))}
          <div
            className="history-data"
            role="slider"
            tabIndex={0}
            aria-label={`${title}历史采样`}
            aria-valuemin={1}
            aria-valuemax={series.length}
            aria-valuenow={index + 1}
            aria-valuetext={`${timeLabel(point.time)} ${network ? "下行" : title} ${format(point[metric])}${network ? ` 上行 ${format(point.tx)}` : ""}`}
            onPointerMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              const time = first.time + (span * (event.clientX - rect.left)) / rect.width;
              setCursor(
                series.reduce((a, b) => (Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a))
                  .time,
              );
            }}
            onPointerLeave={() => setCursor(null)}
            onBlur={() => setCursor(null)}
            onFocus={() => setCursor(last.time)}
            onKeyDown={(event) => {
              const move: Record<string, number> = {
                ArrowLeft: index - 1,
                ArrowDown: index - 1,
                ArrowRight: index + 1,
                ArrowUp: index + 1,
                Home: 0,
                End: series.length - 1,
              };
              if (event.key === "Escape") {
                setCursor(null);
                return;
              }
              if (!(event.key in move)) return;
              event.preventDefault();
              setCursor(series[Math.max(0, Math.min(series.length - 1, move[event.key]))].time);
            }}
          >
            <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.01" />
                </linearGradient>
              </defs>
              {keys.map((key) => {
                const { line, area } = paths(series, key, x, y);
                return (
                  <g key={key}>
                    {key !== "tx" && <path d={area} fill={`url(#${id})`} />}
                    <path
                      d={line}
                      fill="none"
                      stroke={key === "tx" ? "var(--muted-foreground)" : "var(--primary)"}
                      vectorEffect="non-scaling-stroke"
                      strokeWidth={key === "tx" ? 1.5 : 2}
                      strokeLinecap="round"
                    />
                  </g>
                );
              })}
            </svg>
            {ticks.map((t) => (
              <span className="history-clock" key={t} style={{ left: `${100 * t}%` }}>
                {timeLabel(first.time + t * span)}
              </span>
            ))}
            <div
              className={`history-pointer${visible ? " inspecting" : ""}`}
              style={{ left: `${offset}%` }}
            >
              {point[metric] !== null && (
                <span style={{ top: `${(y(point[metric]) / HEIGHT) * 100}%` }} />
              )}
              {visible && (
                <div className={`history-tip${offset > 50 ? " reverse" : ""}`} aria-hidden="true">
                  <time>{timeLabel(point.time)}</time>
                  <strong>
                    {network ? "下行" : title} {format(point[metric])}
                  </strong>
                  {network && <strong>上行 {format(point.tx)}</strong>}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="history-wait" role="status">
          {!values.length ? (network ? "未检测到网卡" : "未读取到磁盘容量") : "等待下一次采样…"}
        </div>
      )}
    </div>
  );
}
