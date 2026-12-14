import { invoke } from "@tauri-apps/api/core";

const composeFiles = [
  "compose.yaml",
  "compose.yml",
  "docker-compose.yaml",
  "docker-compose.yml",
] as const;
export type ComposeFile = (typeof composeFiles)[number];
export const isComposeFile = (value: string): value is ComposeFile =>
  composeFiles.some((file) => file === value);
export const containerStates = {
  running: "运行中",
  paused: "已暂停",
  restarting: "重启中",
  created: "已创建",
  exited: "已退出",
  dead: "已失效",
  removing: "移除中",
} as const;
export const healthStates = {
  unhealthy: "失败",
  starting: "启动中",
  healthy: "通过",
  unreported: "未报告",
} as const;
export const exitCodes = { nonzero: "非零", zero: "为零" } as const;
type Counts<T> = Partial<Record<keyof T, number>>;
const detailLimit = 64;
export type ProjectServices = {
  projectDirectory: string;
  configFile: ComposeFile;
  observedAt: number;
  states: Counts<typeof containerStates>;
  details:
    | { status: "complete"; health: Counts<typeof healthStates>; exits: Counts<typeof exitCodes> }
    | { status: "tooMany"; limit: number }
    | { status: "unavailable" };
};

function validCounts(
  counts: Record<string, number>,
  labels: Record<string, string>,
  expected?: number,
) {
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) return false;
  let total = 0;
  for (const [key, n] of Object.entries(counts)) {
    if (!Object.keys(labels).includes(key) || !Number.isSafeInteger(n) || n < 1) return false;
    total += n;
  }
  return expected === undefined ? total <= 2048 : total === expected;
}

function validDetails({ states, details }: ProjectServices) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return false;
  const { running = 0, exited = 0 } = states;
  const targets = running + exited;
  const fields = Object.keys(details).length;
  if (targets > detailLimit)
    return details.status === "tooMany" && fields === 2 && details.limit === detailLimit;
  if (details.status === "unavailable") return fields === 1 && targets > 0;
  return (
    details.status === "complete" &&
    fields === 3 &&
    validCounts(details.health, healthStates, running) &&
    validCounts(details.exits, exitCodes, exited)
  );
}

// 只接受本次点击后的完整计数，拒绝旧路径、旧文件、任意标签及可执行字段。
export async function checkProjectServices(directory: string, file: ComposeFile) {
  const started = Date.now();
  const report = await invoke<ProjectServices>("docker_project_services", { path: directory });
  const end = Date.now();
  if (
    report?.projectDirectory !== directory ||
    report.configFile !== file ||
    !isComposeFile(file) ||
    Object.keys(report).length !== 5 ||
    !Number.isSafeInteger(report.observedAt) ||
    report.observedAt < started ||
    report.observedAt > end ||
    end - started > 40_000 ||
    !validCounts(report.states, containerStates) ||
    !validDetails(report)
  )
    throw new Error("容器线索不完整或已过期。");
  return report;
}
