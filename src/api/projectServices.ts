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

const issues = {
  projectFiles:
    "项目目录或 Compose 文件已变化或无法确认。请检查根目录中是否只有一个常规 Compose 文件。",
  environment:
    "检测到 Docker 环境覆盖。请检查启动 Z.Env 时设置的 DOCKER_HOST、DOCKER_CONTEXT 或 DOCKER_CONFIG。",
  client: "无法调用 Docker CLI。请检查安装位置、执行权限和 Z.Env 的 PATH。",
  context: "无法确认本机 Docker 上下文。请检查当前上下文是否使用本机 Unix 套接字。",
  engine: "无法连接本机 Docker 引擎。请检查引擎是否正在运行，以及当前上下文是否正确。",
  list: "无法读取完整的容器列表。请检查 Docker CLI 和引擎状态后重试。",
  timeout: "Docker 请求超时。请检查引擎是否有响应后重试。",
  changed: "核对期间 Docker 配置、上下文或引擎发生变化。请确认当前连接后重新核对。",
  unavailable: "请确认容器模块已启用，然后重新核对。",
  incomplete: "容器线索不完整或已过期，请重新核对。",
};

export class ProjectServiceError extends Error {
  constructor(readonly code: keyof typeof issues) {
    super(issues[code]);
  }
}

type Counts<T> = Partial<Record<keyof T, number>>;
const detailLimit = 64;
export type ProjectServices = {
  projectDirectory: string;
  configFile: ComposeFile;
  observedAt: number;
  states: Counts<typeof containerStates>;
  details:
    | {
        status: "complete";
        inspectedAt?: number;
        health: Counts<typeof healthStates>;
        exits: Counts<typeof exitCodes>;
      }
    | { status: "tooMany"; limit: number }
    | { status: "stateChanged" }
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

function validDetails({ states, details, observedAt }: ProjectServices, end: number) {
  if (!details || typeof details !== "object" || Array.isArray(details)) return false;
  const { running = 0, exited = 0 } = states;
  const targets = running + exited;
  const fields = Object.keys(details).length;
  if (targets > detailLimit)
    return details.status === "tooMany" && fields === 2 && details.limit === detailLimit;
  if (details.status === "unavailable" || details.status === "stateChanged")
    return fields === 1 && targets > 0;
  if (details.status !== "complete") return false;
  const { inspectedAt } = details;
  const validSample =
    targets === 0
      ? fields === 3
      : fields === 4 &&
        typeof inspectedAt === "number" &&
        Number.isSafeInteger(inspectedAt) &&
        inspectedAt >= observedAt &&
        inspectedAt <= end;
  return (
    validSample &&
    validCounts(details.health, healthStates, running) &&
    validCounts(details.exits, exitCodes, exited)
  );
}

// 只接受本次点击后的完整计数，拒绝旧路径、旧文件、任意标签及可执行字段。
export async function checkProjectServices(directory: string, file: ComposeFile) {
  const started = Date.now();
  const report = await invoke<ProjectServices>("docker_project_services", {
    path: directory,
  }).catch((cause: unknown) => {
    // 只识别固定错误码。旧版命令、模块准入或意外异常的原文不进入界面。
    const code =
      typeof cause === "string" && Object.prototype.hasOwnProperty.call(issues, cause)
        ? (cause as keyof typeof issues)
        : "unavailable";
    throw new ProjectServiceError(code);
  });
  const end = Date.now();
  if (
    report?.projectDirectory !== directory ||
    !isComposeFile(report.configFile) ||
    !isComposeFile(file) ||
    Object.keys(report).length !== 5 ||
    !Number.isSafeInteger(report.observedAt) ||
    report.observedAt < started ||
    report.observedAt > end ||
    end - started > 40_000 ||
    !validCounts(report.states, containerStates) ||
    !validDetails(report, end)
  )
    throw new ProjectServiceError("incomplete");
  if (report.configFile !== file) throw new ProjectServiceError("projectFiles");
  return report;
}
