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
type State = keyof typeof containerStates;
export type ProjectServices = {
  projectDirectory: string;
  configFile: ComposeFile;
  observedAt: number;
  states: Partial<Record<State, number>>;
};

// 只接受本次点击后的完整计数，拒绝旧路径、旧文件、任意标签及可执行字段。
export async function checkProjectServices(directory: string, file: ComposeFile) {
  const started = Date.now();
  const report = await invoke<ProjectServices>("docker_project_services", { path: directory });
  const end = Date.now();
  const counts = report?.states;
  if (
    report?.projectDirectory !== directory ||
    report.configFile !== file ||
    !isComposeFile(file) ||
    Object.keys(report).length !== 4 ||
    !Number.isSafeInteger(report.observedAt) ||
    report.observedAt < started ||
    report.observedAt > end ||
    end - started > 40_000 ||
    !counts ||
    typeof counts !== "object" ||
    Array.isArray(counts) ||
    Object.entries(counts).some(
      ([state, n]) =>
        !Object.keys(containerStates).includes(state) || !Number.isSafeInteger(n) || n < 1,
    ) ||
    Object.values(counts).reduce((sum, n) => sum + n, 0) > 2048
  )
    throw new Error("容器线索不完整或已过期。");
  return report;
}
