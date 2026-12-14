import { invoke } from "@tauri-apps/api/core";
import { operationCancel } from "../api";

export const launchNames = { terminal: "终端", vsCode: "VS Code", cursor: "Cursor" };
export type LaunchTarget = keyof typeof launchNames;
export type Baseline =
  { kind: "absent" | "unknown" } | { kind: "commit"; branch: string | null; oid: string };
export interface LaunchPreview {
  projectDirectory: string;
  baseline: Baseline;
  targets: LaunchTarget[];
  permit: { planId: string; expiresAt: number } | null;
}
export interface LaunchReceipt {
  planId: string;
  projectDirectory: string;
  target: LaunchTarget;
  sentAt: number;
}

function validId(id: string) {
  return typeof id === "string" && /^launch-[a-f0-9]{1,16}-[a-f0-9]{1,16}$/.test(id);
}

export function discardLaunch(plan?: LaunchPreview) {
  const id = plan?.permit?.planId;
  if (id && validId(id)) {
    void operationCancel(id).catch(() => {
      /* 已过期、已消费或模块已停用。 */
    });
  }
}

function validBaseline(baseline: Baseline) {
  if (baseline?.kind === "absent" || baseline?.kind === "unknown") return true;
  return (
    baseline?.kind === "commit" &&
    typeof baseline.oid === "string" &&
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseline.oid) &&
    (baseline.branch === null ||
      (typeof baseline.branch === "string" &&
        baseline.branch.length > 0 &&
        baseline.branch.length <= 512 &&
        !/[\p{Cc}\p{Cf}\s]/u.test(baseline.branch)))
  );
}

export async function previewLaunch(path: string, demo: boolean) {
  const data = await invoke<LaunchPreview>("project_launch_plan", { path });
  const permit = data?.permit;
  const targets = data?.targets;
  if (
    data?.projectDirectory !== path ||
    !validBaseline(data.baseline) ||
    !Array.isArray(targets) ||
    targets.some((t) => typeof t !== "string" || !Object.keys(launchNames).includes(t)) ||
    new Set(targets).size !== targets.length ||
    (demo || !targets.length
      ? permit !== null
      : !permit ||
        !validId(permit.planId) ||
        !Number.isSafeInteger(permit.expiresAt) ||
        permit.expiresAt <= Date.now())
  ) {
    discardLaunch(data);
    throw new Error("目录或应用信息不完整，或请求已过期。请重新核对。");
  }
  return data;
}

export async function executeLaunch(data: LaunchPreview, target: LaunchTarget) {
  const permit = data.permit;
  if (!permit || !data.targets.includes(target) || permit.expiresAt <= Date.now()) {
    throw new Error("打开请求已失效，请重新核对。");
  }
  const receipt = await invoke<LaunchReceipt>("project_launch_execute", {
    planId: permit.planId,
    target,
  });
  if (
    receipt?.planId !== permit.planId ||
    receipt.projectDirectory !== data.projectDirectory ||
    receipt.target !== target ||
    !Number.isSafeInteger(receipt.sentAt) ||
    receipt.sentAt <= 0
  ) {
    throw new Error("无法核实系统回执，请先查看目标窗口。");
  }
  return receipt;
}
