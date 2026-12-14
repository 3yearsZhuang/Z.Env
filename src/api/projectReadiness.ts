import { invoke } from "@tauri-apps/api/core";
import type { Selection } from "../lib/modules";

export const domains = ["node", "python", "dependencies", "ai", "containers"] as const;
export type Domain = (typeof domains)[number];
export type Runtime = "node" | "python";
export type Finding = {
  domain: Domain;
  required: string;
  observed: string;
  scope: string;
  evidence: string[];
  status: "undeclared" | "pending" | "conflict" | "unknown" | "skipped";
  nextAction:
    | "none"
    | "reviewFiles"
    | "checkVersion"
    | "reviewDependencies"
    | "openAi"
    | "openContainers"
    | "enableModule";
};
export type ReadinessReport = { projectDirectory: string; domains: Finding[] };
export const moduleFor = (domain: Domain) =>
  domain === "ai" || domain === "containers" ? domain : "development";

const pendingActions: Record<Domain, Finding["nextAction"]> = {
  node: "checkVersion",
  python: "checkVersion",
  dependencies: "reviewDependencies",
  ai: "openAi",
  containers: "openContainers",
};

function valid(item: Finding, enabled: Selection) {
  if (
    !item ||
    !domains.includes(item.domain) ||
    typeof item.required !== "string" ||
    !item.required ||
    typeof item.observed !== "string" ||
    !item.observed ||
    typeof item.scope !== "string" ||
    !item.scope ||
    !Array.isArray(item.evidence) ||
    !item.evidence.every((e) => typeof e === "string" && e)
  )
    return false;
  if (!enabled[moduleFor(item.domain)])
    return (
      item.status === "skipped" &&
      item.nextAction === (item.evidence.length ? "enableModule" : "none")
    );
  switch (item.status) {
    case "undeclared":
      return item.nextAction === "none" && !item.evidence.length;
    case "pending":
      return item.nextAction === pendingActions[item.domain] && item.evidence.length > 0;
    case "conflict":
    case "unknown":
      return item.nextAction === "reviewFiles";
    default:
      return false;
  }
}

// 仅读取当前目录的磁盘声明。模块选择由原生端独立读取，前端拒绝陈旧或缺项的结果。
export async function readProjectReadiness(directory: string, enabled: Selection) {
  const report = await invoke<ReadinessReport>("project_readiness", { path: directory });
  if (report?.projectDirectory !== directory) throw new Error("项目目录已变化，请重新读取。");
  if (
    !Array.isArray(report.domains) ||
    report.domains.length !== domains.length ||
    !report.domains.every((item) => valid(item, enabled)) ||
    new Set(report.domains.map((item) => item.domain)).size !== domains.length
  )
    throw new Error("项目体检结果不完整或模块设置已变化，请重新体检。");
  return report;
}
