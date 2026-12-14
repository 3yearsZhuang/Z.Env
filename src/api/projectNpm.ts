import { invoke } from "@tauri-apps/api/core";
import type { ExecutionRecord } from "./operationPlan";

export interface NpmInstall {
  kind: "install";
  planId: string;
  expiresAt: number;
  node: string;
  npm: string;
  executable: string;
}

export interface NpmPreview {
  projectDirectory: string;
  direct: { name: string; locked: string; installed: string | null }[];
  hooks: string[];
  packageCount: number;
  packagesWithHooks: number;
  decision:
    NpmInstall | { kind: "empty" | "matched" | "preserve" } | { kind: "blocked"; reason: string };
}

const version = (s: string) => typeof s === "string" && /^\d+\.\d+\.\d+$/.test(s);
const text = (s: string) => typeof s === "string" && s.trim().length > 0 && !/[\r\n\t]/.test(s);

function valid(data: NpmPreview) {
  const { direct, decision, packageCount, hooks, packagesWithHooks } = data;
  if (
    !Array.isArray(direct) ||
    direct.length > 256 ||
    direct.some(
      (d) =>
        !d ||
        !text(d.name) ||
        !version(d.locked) ||
        !(d.installed === null || version(d.installed)),
    ) ||
    new Set(direct.map((d) => d.name)).size !== direct.length ||
    !Number.isSafeInteger(packageCount) ||
    packageCount < direct.length ||
    packageCount > 16000 ||
    !Number.isSafeInteger(packagesWithHooks) ||
    packagesWithHooks < 0 ||
    packagesWithHooks > packageCount ||
    !Array.isArray(hooks) ||
    hooks.some((h) => !text(h)) ||
    !decision
  )
    return false;
  if (!direct.length) return decision.kind === "empty";
  const matches = direct.every((d) => d.installed === d.locked);
  switch (decision.kind) {
    case "matched":
      return matches;
    case "preserve":
      return !matches;
    case "blocked":
      return text(decision.reason);
    case "install":
      return (
        direct.every((d) => d.installed === null) &&
        text(decision.executable) &&
        version(decision.node) &&
        version(decision.npm) &&
        typeof decision.planId === "string" &&
        /^npm-[a-f0-9]+-[a-f0-9]+$/.test(decision.planId) &&
        Number.isSafeInteger(decision.expiresAt) &&
        decision.expiresAt > Date.now()
      );
    default:
      return false;
  }
}

export async function npmPreview(path: string) {
  const data = await invoke<NpmPreview>("project_npm_plan", { path });
  if (data?.projectDirectory !== path || !valid(data))
    throw new Error("依赖核对结果不完整、已过期或项目已变化，请重新核对。");
  return data;
}

export async function installNpm(plan: NpmInstall) {
  if (plan.expiresAt <= Date.now()) throw new Error("安装计划已过期，请重新核对。");
  const record = await invoke<ExecutionRecord>("project_npm_execute", { planId: plan.planId });
  if (
    record?.schemaVersion !== 1 ||
    record.id !== plan.planId ||
    record.action !== "installNpmDependencies" ||
    record.status !== "completed" ||
    record.outcome !== "verified" ||
    !Array.isArray(record.steps) ||
    record.steps.length !== 3 ||
    !["preflight", "command", "verify"].every(
      (kind, i) => record.steps[i]?.kind === kind && record.steps[i].status === "completed",
    )
  ) {
    throw new Error("未能确认本次安装的结果，请重新核对项目依赖。");
  }
}
