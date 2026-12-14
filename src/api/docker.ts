import { invoke } from "@tauri-apps/api/core";
import type { ExecutionRecord } from "./operationPlan";

export type ContainerAction = "start" | "stop" | "restart";
export interface Container {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  project: string;
  service: string;
}
export interface DockerInventory {
  context: string;
  engineKey: string;
  containers: Container[];
  canManage: boolean;
  overrideSource: "DOCKER_CONTEXT" | "DOCKER_HOST" | null;
}
export type ContainerRef = Pick<Container, "id" | "name" | "state"> & { engineKey: string };
export interface ContainerPlan {
  planId: string;
  context: string;
  target: ContainerRef;
  action: ContainerAction;
  expiresAt: number;
}
export interface ResourceSample {
  id: string;
  cpu: string;
  memory: string;
  network: string;
  disk: string;
  pids: string;
}
export interface LogTail {
  id: string;
  lines: string[];
}

const hash = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const text = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 8192 && !/\p{Cc}/u.test(v);
export async function dockerContainers() {
  const data = await invoke<DockerInventory>("docker_containers");
  const ids = new Set<string>();
  if (
    !data ||
    !text(data.context) ||
    !data.context ||
    !hash(data.engineKey) ||
    typeof data.canManage !== "boolean" ||
    ![null, "DOCKER_HOST", "DOCKER_CONTEXT"].includes(data.overrideSource) ||
    !Array.isArray(data.containers) ||
    data.containers.length > 2048
  )
    throw new Error("Docker 清单无效，请刷新。");
  for (const item of data.containers) {
    if (
      !item ||
      !hash(item.id) ||
      ids.has(item.id) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/.test(item.name) ||
      !item.image ||
      !/^[a-z]{1,32}$/.test(item.state) ||
      ![
        item.name,
        item.image,
        item.state,
        item.status,
        item.ports,
        item.project,
        item.service,
      ].every(text)
    )
      throw new Error("容器信息缺失或重复，请刷新 Docker 清单。");
    ids.add(item.id);
  }
  return data;
}
export function containerTarget(data: DockerInventory, row: Container): ContainerRef {
  return { engineKey: data.engineKey, id: row.id, name: row.name, state: row.state };
}
export async function dockerStats(target: ContainerRef) {
  const sample = await invoke<ResourceSample>("docker_container_stats", { target });
  if (
    sample?.id !== target.id ||
    ![sample.cpu, sample.memory, sample.network, sample.disk, sample.pids].every(text)
  )
    throw new Error("容器资源与当前目标不一致，请刷新。");
  return sample;
}
export async function dockerLogs(target: ContainerRef) {
  const logs = await invoke<LogTail>("docker_container_logs", { target });
  if (
    logs?.id !== target.id ||
    !Array.isArray(logs.lines) ||
    logs.lines.length > 120 ||
    !logs.lines.every((line) => typeof line === "string") ||
    logs.lines.join("\n").length > 262144
  )
    throw new Error("容器日志响应无效，请刷新。");
  return logs;
}
export async function dockerPlan(data: DockerInventory, row: Container, action: ContainerAction) {
  if (!data.canManage) throw new Error("此环境只支持查看容器。");
  const target = containerTarget(data, row);
  const plan = await invoke<ContainerPlan>("docker_container_plan", { target, action });
  if (
    !plan ||
    typeof plan.planId !== "string" ||
    !/^docker-[a-f0-9]+-[a-f0-9]+$/.test(plan.planId) ||
    plan.action !== action ||
    plan.context !== data.context ||
    plan.target?.engineKey !== target.engineKey ||
    plan.target.id !== row.id ||
    plan.target.name !== row.name ||
    plan.target.state !== row.state ||
    !Number.isSafeInteger(plan.expiresAt) ||
    plan.expiresAt <= Date.now()
  )
    throw new Error("容器计划与当前选择不一致或已过期，请刷新。");
  return plan;
}
const actions = {
  start: "startContainer",
  stop: "stopContainer",
  restart: "restartContainer",
} as const;
export async function dockerExecute(plan: ContainerPlan) {
  if (plan.expiresAt <= Date.now()) throw new Error("确认已过期，请重新选择容器操作。");
  const record = await invoke<ExecutionRecord>("docker_container_execute", { planId: plan.planId });
  if (
    record?.schemaVersion !== 1 ||
    record.id !== plan.planId ||
    record.action !== actions[plan.action]
  )
    throw new Error("执行记录与容器计划不匹配，请核对实际状态。");
  if (
    record.status !== "completed" ||
    record.outcome !== "verified" ||
    !Array.isArray(record.steps) ||
    record.steps.length !== 3 ||
    !["preflight", "command", "verify"].every(
      (kind, index) =>
        record.steps[index]?.kind === kind && record.steps[index]?.status === "completed",
    )
  )
    throw new Error("无法确认操作后的容器状态，请刷新后核对。");
  return record;
}
