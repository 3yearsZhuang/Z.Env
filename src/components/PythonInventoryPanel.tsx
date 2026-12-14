import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { pythonBindings, type PythonBinding } from "../api/pythonProject";
import { useInventory } from "../lib/useInventory";
import type { CatalogReadState } from "../lib/catalogEvidence";
import type { InventoryInstallRequest, InventoryTool } from "../lib/inventoryNavigation";
import { completePythonSource as complete, pythonSources as SOURCES } from "../lib/pythonSources";
import { ChevronDown, ClipboardList, RefreshCw } from "lucide-react";
import "./InventoryPanel.css";
import "./PythonInventoryPanel.css";
import { Button } from "./ui/button";
const OperationPlanDialog = lazy(() => import("./OperationPlanDialog"));
const HEALTH = { healthy: "已验证 CPython", unverified: "未验证", broken: "异常" };
const OWNERSHIP = { owned: "已确认归属", observed: "仅观测", unknown: "归属未知" };
interface Props {
  active: boolean;
  focusRequest: number;
  refreshRequest: number;
  onReadState: (state: CatalogReadState) => void;
  installRequest?: InventoryInstallRequest;
  onInstallRequestHandled?: (requestId: number) => void;
  planDialogOwner?: InventoryTool | null;
  claimPlanDialog?: (toolId: InventoryTool) => number | null;
  releasePlanDialog?: (toolId: InventoryTool, token: number) => void;
}
export default function PythonInventoryPanel({
  active,
  focusRequest,
  refreshRequest,
  onReadState,
  installRequest,
  onInstallRequestHandled,
  planDialogOwner,
  claimPlanDialog,
  releasePlanDialog,
}: Props) {
  const state = useInventory(active, "python");
  const [planning, setPlanning] = useState<{
    installationId: string | null;
    action?: "install" | "verify" | "bind" | "unbind";
    bindingId?: string;
    initialProviderId?: InventoryInstallRequest["providerId"];
    initialPackageId?: string;
    openerElement?: HTMLElement | null;
    ownershipToken?: number;
  } | null>(null);
  const foreignPlanning = Boolean(planDialogOwner && planDialogOwner !== "python");
  const openPlan = useCallback(
    (next: Omit<NonNullable<typeof planning>, "ownershipToken">) => {
      if (planning || foreignPlanning) return false;
      const token = claimPlanDialog?.("python");
      if (claimPlanDialog && token === null) return false;
      setPlanning({ ...next, ownershipToken: token ?? undefined });
      return true;
    },
    [planning, foreignPlanning, claimPlanDialog],
  );
  const closePlan = useCallback(() => {
    if (!planning) return;
    setPlanning((current) => (current === planning ? null : current));
    if (planning.ownershipToken !== undefined)
      releasePlanDialog?.("python", planning.ownershipToken);
  }, [planning, releasePlanDialog]);
  const [bindings, setBindings] = useState<PythonBinding[]>([]);
  const [bindingError, setBindingError] = useState(false);
  const handledInstalls = useRef(new Set<number>());
  const [pendingInstall, setPendingInstall] = useState<{
    request: InventoryInstallRequest;
    baselineSnapshotId: string | undefined;
    refreshRequested: boolean;
    waitingForDialog: boolean;
  } | null>(null);
  useEffect(() => {
    if (!installRequest || handledInstalls.current.has(installRequest.requestId)) {
      setPendingInstall(null);
      return;
    }
    setPendingInstall((pending) =>
      pending?.request.requestId === installRequest.requestId
        ? (planning || foreignPlanning) && !pending.waitingForDialog
          ? { ...pending, waitingForDialog: true }
          : pending
        : {
            request: installRequest,
            baselineSnapshotId: state.snapshot?.requestId,
            refreshRequested: false,
            waitingForDialog: Boolean(planning || foreignPlanning),
          },
    );
  }, [installRequest, state.snapshot?.requestId, planning, foreignPlanning]);
  useEffect(() => {
    if (
      !pendingInstall ||
      installRequest?.requestId !== pendingInstall.request.requestId ||
      !active ||
      planning ||
      foreignPlanning
    )
      return;
    if (pendingInstall.waitingForDialog) {
      setPendingInstall({
        ...pendingInstall,
        baselineSnapshotId: state.snapshot?.requestId,
        waitingForDialog: false,
        refreshRequested: false,
      });
      return;
    }
    if (state.loading || state.waiting || state.cancelling || state.error) return;
    if (
      state.ready &&
      state.snapshot &&
      state.snapshot.requestId !== pendingInstall.baselineSnapshotId
    ) {
      const request = pendingInstall.request;
      if (
        !openPlan({
          installationId: null,
          action: "install",
          initialProviderId: request.providerId,
          initialPackageId: request.packageId,
          openerElement: request.opener,
        })
      )
        return;
      handledInstalls.current.add(request.requestId);
      setPendingInstall(null);
      onInstallRequestHandled?.(request.requestId);
    } else if (!pendingInstall.refreshRequested) {
      setPendingInstall({ ...pendingInstall, refreshRequested: true });
      void state.refresh();
    }
  }, [
    pendingInstall,
    installRequest,
    active,
    planning,
    foreignPlanning,
    openPlan,
    state.loading,
    state.waiting,
    state.cancelling,
    state.error,
    state.ready,
    state.snapshot,
    state.refresh,
    onInstallRequestHandled,
  ]);
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(0),
    refreshed = useRef(refreshRequest);
  const panelId = useId();
  useEffect(() => {
    onReadState({
      snapshot: state.snapshot,
      loading: state.loading || state.cancelling,
      error: state.error,
    });
  }, [state.snapshot, state.loading, state.cancelling, state.error, onReadState]);
  useEffect(() => {
    if (active && focusRequest > focused.current) {
      focused.current = focusRequest;
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView?.({ block: "start" });
    }
  }, [active, focusRequest]);
  useEffect(() => {
    if (state.waiting || state.cancelling) {
      refreshed.current = refreshRequest;
      return;
    }
    if (active && !state.loading && refreshed.current !== refreshRequest) {
      refreshed.current = refreshRequest;
      void state.refresh();
    }
  }, [active, refreshRequest, state.loading, state.waiting, state.cancelling, state.refresh]);
  useEffect(() => {
    if (!active || !state.snapshot) return;
    let stopped = false;
    void pythonBindings()
      .then((items) => {
        if (!stopped) {
          setBindings(items);
          setBindingError(false);
        }
      })
      .catch(() => {
        if (!stopped) {
          setBindings([]);
          setBindingError(true);
        }
      });
    return () => {
      stopped = true;
    };
  }, [active, state.snapshot]);
  const records = state.snapshot?.installations.filter((i) => i.toolId === "python") ?? [];
  const providers = state.snapshot?.providers ?? [];
  const stale = !active || state.loading || Boolean(state.error);
  const allComplete =
    !stale && SOURCES.every((s) => complete(providers.find((p) => p.providerId === s.id)));
  return (
    <section
      className="inventory-panel python-inventory"
      aria-labelledby={`${panelId}-heading`}
      aria-busy={state.loading}
    >
      <div className="inventory-head">
        <h2 ref={heading} tabIndex={-1} id={`${panelId}-heading`} aria-label="Python 本机清单">
          安装来源
        </h2>
        <div className="inventory-actions">
          <Button
            size="sm"
            disabled={!active || !state.ready || Boolean(planning) || foreignPlanning}
            onClick={() => openPlan({ installationId: null })}
          >
            <ClipboardList size={14} aria-hidden="true" />
            预览 Python 安装计划
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label="刷新 Python 来源"
            disabled={!active || state.loading || Boolean(planning)}
            onClick={() => void state.refresh()}
          >
            <RefreshCw
              size={14}
              className={state.loading ? "state-spinning" : undefined}
              aria-hidden="true"
            />
            刷新全部
          </Button>
          {state.loading && (
            <Button
              size="sm"
              variant="secondary"
              disabled={state.cancelling}
              onClick={() => void state.cancel()}
            >
              {state.cancelling ? "Python 取消中…" : "取消 Python 刷新"}
            </Button>
          )}
        </div>
      </div>
      <div className="inventory-body">
        {pendingInstall && installRequest?.requestId === pendingInstall.request.requestId && (
          <p role="status">
            安装计划请求等待最新清单与当前计划结束。
            <Button
              variant="secondary"
              onClick={() => {
                const id = pendingInstall.request.requestId;
                handledInstalls.current.add(id);
                setPendingInstall(null);
                onInstallRequestHandled?.(id);
              }}
            >
              取消安装计划请求
            </Button>
          </p>
        )}
        {state.loading && (
          <p className="inventory-progress" role="status">
            {state.waiting ? "等待旧读取结束后扫描 Python…" : "正在读取 Python 来源…"}
          </p>
        )}
        {state.error && (
          <p className="inventory-feedback" role="alert">
            Python 来源读取失败：{state.error}。
            {state.snapshot ? "当前显示上次读取结果。" : "请重试读取。"}
          </p>
        )}
        <div className="inventory-sources python-source-grid">
          {SOURCES.map((source) => {
            const report = providers.find((p) => p.providerId === source.id);
            const count = records.filter(
              (record) => record.providerPackage.providerId === source.id,
            ).length;
            const confirmed = !stale && complete(report);
            const label = `${confirmed ? "刷新" : "重试"} ${source.name} Python 来源`;
            return (
              <section
                key={source.id}
                className="inventory-source"
                aria-label={`${source.name} Python 来源`}
              >
                <div className="inventory-source-head">
                  <h3>{source.name}</h3>
                  <button
                    type="button"
                    className="inventory-source-refresh"
                    aria-label={label}
                    title={label}
                    disabled={!active || state.loading || Boolean(planning)}
                    onClick={() => void state.refresh(source.id)}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                  </button>
                </div>
                <p className={`inventory-source-status${confirmed ? " is-complete" : ""}`}>
                  {state.loading
                    ? "读取中…"
                    : stale
                      ? "待重新核对"
                      : complete(report)
                        ? "读取完成"
                        : report?.status === "unsupported"
                          ? "当前范围不支持"
                          : "来源未知或读取未完整"}
                </p>
                <p className="inventory-source-count">
                  {count ? `${count} 条来源记录` : confirmed ? "未发现记录" : "安装情况未知"}
                </p>
                <div className="inventory-source-flags">
                  {report?.error && <p>{report.error.message}</p>}
                  {report?.stale && <p>含上次记录，已标过期</p>}
                  {report?.coverage.truncated && <p>达到预算，结果已截断</p>}
                </div>
              </section>
            );
          })}
        </div>
        <div className="inventory-list-head">
          <h3>
            安装记录 <span>{records.length}</span>
          </h3>
          <p role="status">
            {records.length} 条来源记录 ·{" "}
            {stale
              ? "当前状态待核对"
              : `${records.filter((i) => !i.stale && i.health === "healthy").length} 条通过隔离探针`}
          </p>
          {state.snapshot && (
            <p>最近快照：{new Date(state.snapshot.observedAt).toLocaleString("zh-CN")}</p>
          )}
        </div>
        {records.length === 0 && !state.loading && (
          <p className="inventory-empty">
            {allComplete
              ? "本次受支持来源中未观察到 Python 安装，不代表系统中绝对不存在。"
              : "尚无 Python 安装记录；来源未完整确认，不能判定未安装。"}
          </p>
        )}
        <ul className="inventory-instances python-instance-list">
          {records.map((item) => (
            <li key={item.installationId} className="inventory-instance">
              <details>
                <summary>
                  <span className="inventory-instance-main">
                    <span className="inventory-instance-title">
                      <strong>{item.version ?? "版本未知"}</strong>
                      <span
                        className="python-health"
                        data-health={stale || item.stale ? "stale" : item.health}
                      >
                        {stale || item.stale ? "上次记录 · 待核对" : HEALTH[item.health]}
                      </span>
                    </span>
                    <span className="inventory-instance-meta">
                      <span>{item.providerPackage.providerId}</span>
                      <code>{item.providerPackage.packageId}</code>
                      <span>{item.architecture ?? "架构未知"}</span>
                      <span>{OWNERSHIP[item.ownership]}</span>
                    </span>
                    <code className="inventory-location">{item.locator}</code>
                  </span>
                  <ChevronDown size={16} aria-hidden="true" className="inventory-disclosure" />
                </summary>
                <div className="inventory-instance-body">
                  <dl className="inventory-fields">
                    <div>
                      <dt>原生包</dt>
                      <dd>
                        {item.providerPackage.packageId} · {item.providerPackage.kind}
                      </dd>
                    </div>
                    <div>
                      <dt>架构</dt>
                      <dd>{item.architecture ?? "未知"}</dd>
                    </div>
                    <div>
                      <dt>文件</dt>
                      <dd>
                        <code>{item.executablePath ?? "未提供"}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>真实路径</dt>
                      <dd>
                        <code>{item.canonicalExecutablePath ?? "未知"}</code>
                      </dd>
                    </div>
                  </dl>
                  <p>声明目录与实际版本分别核对；来源健康不代表项目或终端正在使用。</p>
                  <Button
                    variant="secondary"
                    disabled={
                      !active ||
                      Boolean(planning) ||
                      foreignPlanning ||
                      !state.ready ||
                      state.loading ||
                      Boolean(state.error) ||
                      item.stale ||
                      item.health !== "healthy" ||
                      item.providerPackage.providerId !== "mise"
                    }
                    title={
                      item.providerPackage.providerId !== "mise"
                        ? "Python 绑定当前只支持 mise 管理的实例"
                        : undefined
                    }
                    onClick={() =>
                      openPlan({ installationId: item.installationId, action: "bind" })
                    }
                  >
                    绑定此实例到项目
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={
                      !active ||
                      Boolean(planning) ||
                      foreignPlanning ||
                      !state.ready ||
                      state.loading ||
                      Boolean(state.error) ||
                      item.stale ||
                      item.health !== "healthy" ||
                      item.providerPackage.providerId === "path"
                    }
                    onClick={() => openPlan({ installationId: item.installationId })}
                  >
                    预览重新验证此 Python 实例
                  </Button>
                  <h4>观测证据</h4>
                  <ul className="inventory-evidence">
                    {item.evidence.map((e, index) => (
                      <li key={index}>
                        <code>{e.kind}</code>
                        <p>{e.path}</p>
                        <p>{e.detail ?? "未提供说明"}</p>
                      </li>
                    ))}
                  </ul>
                  {state.snapshot?.aliases
                    .filter((a) => a.installationId === item.installationId)
                    .map((a, index) => (
                      <p key={index}>
                        同文件关联：<code>{a.evidence.canonicalExecutablePath}</code>
                        。来源身份和归属各自保留。
                      </p>
                    ))}
                </div>
              </details>
            </li>
          ))}
        </ul>
        {bindingError && (
          <p className="inventory-feedback" role="alert">
            未能读取 Python 绑定，请刷新来源后重试。
          </p>
        )}
        {bindings.length > 0 && (
          <section className="python-bindings" aria-label="Python 项目绑定">
            <h3>已有 Python 绑定</h3>
            <ul>
              {bindings.map((binding) => (
                <li key={binding.bindingId}>
                  <p>
                    <code>{binding.version}</code> · {binding.scope === "global" ? "全局" : "项目"}{" "}
                    · <code>{binding.configPath}</code>
                  </p>
                  <Button
                    variant="secondary"
                    disabled={!active || !state.ready || Boolean(planning) || foreignPlanning}
                    onClick={() =>
                      openPlan({
                        installationId: binding.installationId,
                        action: "unbind",
                        bindingId: binding.bindingId,
                      })
                    }
                  >
                    解除绑定
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="inventory-footnote">
          mise、uv、pyenv 精确安装与 Homebrew core formula
          安装/卸载以计划中的能力、归属和影响为准。绑定后请核对实际生效的版本。
        </p>
      </div>
      {planning && state.snapshot && (
        <Suspense fallback={<p role="status">正在加载 Python 操作计划…</p>}>
          <OperationPlanDialog
            toolId="python"
            snapshotRequestId={state.snapshot.requestId}
            reviewSnapshot={active && state.ready ? state.snapshot : undefined}
            installationId={planning.installationId}
            initialAction={planning.action === "verify" ? undefined : planning.action}
            initialProviderId={planning.initialProviderId}
            initialPackageId={planning.initialPackageId}
            openerElement={planning.openerElement}
            initialBinding={
              planning.action === "bind"
                ? { strategy: "direct", scope: "project", projectPath: "" }
                : undefined
            }
            initialBindingId={planning.bindingId}
            onClose={closePlan}
            onFinished={() => {
              if (active) void state.refresh();
            }}
          />
        </Suspense>
      )}
    </section>
  );
}
