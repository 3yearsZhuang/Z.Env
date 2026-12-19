import { useCallback, useEffect, useRef, useState } from "react";
import { inventoryCancel } from "../api/inventoryQuery";
import { projectEnvironment, type ProjectEnvironment } from "../api/projectEnvironment";
import type { InventorySnapshot } from "../api/inventory";
import { pythonProject, type PythonProjectRequest } from "../api/pythonProject";
import { completePythonSource, pythonSourceName } from "./pythonSources";
import { useInventory } from "./useInventory";
import { projectDirectory, sameProjectDirectory } from "./recentProjects";
let sequence = 0;
type Request = PythonProjectRequest & { probe: boolean };
type ReportIdentity = { requestId: string; snapshotRequestId: string };

async function readNode(request: Request) {
  const result = await projectEnvironment(request);
  if (
    result.configurationPath !== request.path ||
    !sameProjectDirectory(projectDirectory(request.path), result.projectDirectory)
  ) {
    throw new Error("返回的 Node.js 项目目录或配置文件与当前项目不一致");
  }
  return result;
}

export function useProjectEnvironment(path: string, active: boolean, refreshKey = 0) {
  return useProjectReport<ProjectEnvironment>(path, active, refreshKey, "node", readNode);
}

async function readPython(
  { requestId, snapshotRequestId, path }: Request,
  snapshot: InventorySnapshot,
) {
  const result = await pythonProject({ requestId, snapshotRequestId, path });
  if (result.projectDirectory !== path) throw new Error("返回的 Python 项目目录与当前目录不一致");
  const items = new Map(snapshot.installations.map((i) => [i.installationId, i]));
  if (items.size !== snapshot.installations.length) throw new Error("Python 清单中存在重复实例");
  const incomplete = snapshot.providers
    .filter((p) => !completePythonSource(p))
    .map((p) => p.providerId);
  const env = result.virtualEnvironment;
  let bases = 0;
  for (const candidate of result.candidates) {
    const item = items.get(candidate.installationId);
    if (
      !item ||
      item.toolId !== "python" ||
      item.locator !== candidate.locator ||
      item.providerPackage.providerId !== candidate.providerId ||
      item.version !== candidate.version ||
      (candidate.usable &&
        (!candidate.version ||
          item.stale ||
          item.health !== "healthy" ||
          candidate.providerId === "path"))
    ) {
      throw new Error("Python 候选与本次清单不一致，请刷新后重试");
    }
    if (
      env?.state === "linked" &&
      candidate.usable &&
      item.canonicalExecutablePath === env.baseExecutable &&
      snapshot.providers.some((p) => p.providerId === candidate.providerId) &&
      !incomplete.includes(candidate.providerId)
    ) {
      if (
        candidate.providerId !== env.providerId ||
        candidate.version !== env.version ||
        candidate.requirementMatch !== env.requirementMatch
      )
        throw new Error("虚拟环境的基础解释器与本次清单不一致");
      bases++;
    }
    items.delete(candidate.installationId);
  }
  if (items.size) throw new Error("Python 报告缺少本次清单中的实例，请刷新后重试");
  if (env?.state === "linked" && bases !== 1)
    throw new Error("无法在本次清单中确认唯一的虚拟环境基础解释器");
  if (incomplete.length) {
    return {
      ...result,
      inventoryComplete: false,
      issues: [
        ...result.issues.filter((i) => i.code !== "inventoryIncomplete"),
        {
          code: "inventoryIncomplete",
          message:
            incomplete.map(pythonSourceName).join("、") + " 未完整读取，仅显示已核对的结果。",
        },
      ],
    };
  }
  return result;
}

export function usePythonProjectEnvironment(directory: string, active: boolean, refreshKey = 0) {
  return useProjectReport(directory, active, refreshKey, "python", readPython);
}

/** 两个工具独立扫描。换项目、切页或取消后，迟到响应不得恢复旧的成功状态。 */
function useProjectReport<T extends ReportIdentity>(
  path: string,
  active: boolean,
  refreshKey: number,
  tool: "node" | "python",
  read: (request: Request, snapshot: InventorySnapshot) => Promise<T>,
) {
  const inventory = useInventory(active && Boolean(path), tool);
  const snapshot = inventory.snapshot;
  const [report, setReport] = useState<{ path: string; value: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const epoch = useRef(0);
  const current = useRef<{
    id: string;
    epoch: number;
    started: boolean;
    cancelling: boolean;
    cancelAccepted: boolean;
  } | null>(null);
  const flight = useRef<Promise<T> | null>(null);
  const enabled = useRef(false);
  const snapshotId = snapshot?.requestId;
  const run = useCallback(
    async (probe: boolean) => {
      if (
        !enabled.current ||
        !snapshot ||
        !snapshotId ||
        !inventory.ready ||
        !path ||
        current.current
      )
        return;
      const request = {
        id: `project-${Date.now().toString(36)}-${++sequence}`,
        epoch: epoch.current,
        started: false,
        cancelling: false,
        cancelAccepted: false,
      };
      current.current = request;
      setLoading(true);
      setError(null);
      setCancelling(false);
      const valid = () =>
        enabled.current && current.current === request && epoch.current === request.epoch;
      try {
        if (flight.current) await flight.current.catch(() => undefined);
        if (!valid()) return;
        request.started = true;
        const promise = read(
          {
            requestId: request.id,
            snapshotRequestId: snapshotId,
            path,
            probe,
          },
          snapshot,
        );
        flight.current = promise;
        let next: T;
        try {
          next = await promise;
        } finally {
          if (flight.current === promise) flight.current = null;
        }
        if (!valid()) return;
        if (request.cancelAccepted) throw new Error("项目核对已取消，旧的成功结果不再适用");
        if (next.requestId !== request.id || next.snapshotRequestId !== snapshotId)
          throw new Error("项目响应与当前核对身份不一致，请重试");
        setError(null);
        setReport({ path, value: next });
      } catch (reason) {
        if (valid()) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (valid()) {
          current.current = null;
          setLoading(false);
          setCancelling(false);
        }
      }
    },
    [path, snapshotId, snapshot, inventory.ready, read],
  );
  useEffect(() => {
    enabled.current = active && Boolean(path);
    if (enabled.current && snapshotId && !inventory.loading && !inventory.error) void run(false);
    return () => {
      enabled.current = false;
      epoch.current++;
      const request = current.current;
      current.current = null;
      setLoading(false);
      setCancelling(false);
      if (request?.started && !request.cancelling)
        void inventoryCancel(request.id).catch(() => undefined);
    };
  }, [active, path, snapshotId, inventory.loading, inventory.error, run]);
  const lastRefresh = useRef(refreshKey);
  useEffect(() => {
    if (lastRefresh.current !== refreshKey) {
      lastRefresh.current = refreshKey;
      if (active) void inventory.refresh();
    }
  }, [refreshKey, active, inventory.refresh]);
  async function cancel() {
    const request = current.current;
    if (!request) {
      await inventory.cancel();
      return;
    }
    if (request.cancelling) return;
    request.cancelling = true;
    setCancelling(true);
    if (!request.started) {
      current.current = null;
      setLoading(false);
      setCancelling(false);
      setError("项目核对已取消");
      return;
    }
    try {
      const accepted = await inventoryCancel(request.id);
      if (current.current !== request) return;
      request.cancelAccepted = accepted;
      if (!accepted) {
        request.cancelling = false;
        setCancelling(false);
        setError("取消请求未被接受，仍在等待原核对结果");
      }
    } catch (reason) {
      if (current.current === request) {
        request.cancelling = false;
        setCancelling(false);
        setError(String(reason));
      }
    }
  }
  const stale =
    !active ||
    !inventory.ready ||
    !report ||
    report.path !== path ||
    report.value.snapshotRequestId !== snapshotId ||
    loading ||
    inventory.loading ||
    Boolean(error || inventory.error);
  return {
    report: report?.path === path ? report.value : null,
    snapshotId,
    snapshotObservedAt: snapshot?.observedAt ?? 0,
    loading: loading || inventory.loading,
    cancelling: cancelling || inventory.cancelling,
    error: error ?? inventory.error,
    stale,
    probe: () => run(true),
    refresh: inventory.refresh,
    cancel,
  };
}
