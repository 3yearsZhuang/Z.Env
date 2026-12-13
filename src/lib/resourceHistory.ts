import type { SystemStats } from "../api";

export interface Sample {
  time: number;
  cpu: number;
  memory: number;
  disk: number | null;
  rx: number | null;
  tx: number | null;
}

export type Metric = "cpu" | "memory" | "disk" | "rx";

export function diskUsage(stats: SystemStats) {
  const total = stats.disks.reduce((sum, d) => sum + d.totalGb, 0);
  const used = stats.disks.reduce((sum, d) => sum + d.totalGb - d.availableGb, 0);
  return { total, used, percent: total > 0 ? (100 * used) / total : null };
}

export function sample(stats: SystemStats, time = Date.now()): Sample {
  const { interfaces } = stats;
  return {
    time,
    cpu: stats.cpuUsage,
    memory: stats.memoryPercent,
    disk: diskUsage(stats).percent,
    rx: interfaces.length ? interfaces.reduce((sum, i) => sum + i.rxRate, 0) : null,
    tx: interfaces.length ? interfaces.reduce((sum, i) => sum + i.txRate, 0) : null,
  };
}

export function rate(value: number) {
  const index = value >= 1024 ** 3 ? 3 : value >= 1024 ** 2 ? 2 : value >= 1024 ? 1 : 0;
  return [
    (value / 1024 ** index).toFixed(index ? 1 : 0),
    ["B/s", "KB/s", "MB/s", "GB/s"][index],
  ] as const;
}

export function appendSample(history: Sample[], next: Sample) {
  // 系统时钟回拨、连续点击刷新与后台休眠都不能破坏时间轴。
  return [
    ...history.filter((s) => next.time > s.time && next.time - s.time <= 300_000),
    next,
  ].slice(-300);
}
