import { lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  detectSystemVersions,
  detectToolSources,
  envCenterList,
  envCenterConflictCount,
  errorMessage,
  listTools,
  managedAdopt,
  uninstallSystemPackage,
  uninstallVersion,
  useVersion,
  ToolSource,
  ToolInfo,
  type EnvCenterSnapshot,
} from "../api";
import { Camera, ChevronDown, Layers, Plus, RefreshCw, Download } from "lucide-react";
import { confirmWrite } from "../lib/confirm";
import InstallDialog from "./InstallDialog";
import { readEnvInfo } from "../lib/envInfo";
import DoctorPanel from "./DoctorPanel";
import EnvPanel from "./EnvPanel";
import MachinePresetSection from "./MachinePresetSection";
import SnapshotPanel from "./SnapshotPanel";
import NodeInventoryPanel from "./NodeInventoryPanel";
import type { CatalogReadState } from "../lib/catalogEvidence";
import type {
  InventoryInstallRequest,
  InventoryInstallTarget,
  InventoryTool,
} from "../lib/inventoryNavigation";
const PythonInventoryPanel = lazy(() => import("./PythonInventoryPanel"));
const JavaInventoryPanel = lazy(() => import("./JavaInventoryPanel"));
const SoftwareView = lazy(() => import("./SoftwareView"));
import { pageOf, type Navigate, type ToolRequest } from "../lib/nav";
import { useMachineInstall } from "../lib/useMachineInstall";
import { KNOWN_RUNTIMES, TOOL_ICON_PATHS } from "../data/catalog";
import "./EnvironmentView.css";
import { Notice } from "./ui/notice";
import { StateBlock } from "./ui/state-block";
import { Button } from "./ui/button";
import { WorkspaceHeader } from "./Navigation";
import { Tabs, TabsContent } from "./ui/tabs";
import {
  WorkspaceChoice,
  WorkspaceChoices,
  WorkspaceChoiceTab,
  WorkspaceChoiceTabs,
} from "./ui/workspace-choices";

/** 工具徽标：先走显式映射，再按 /tools/{name}.svg 通用查找，都没有则回退名称缩写 */
function ToolBadge({ name }: { name: string }) {
  const [failed, setFailed] = useState(false);
  const key = name.toLowerCase();
  // 支持形如 "nodejs"、"node.js" 的别名
  const explicit = TOOL_ICON_PATHS[key] || TOOL_ICON_PATHS[key.replace(/[\W_]+/g, "")] || null;
  const src = !failed && (explicit || `/tools/${key}.svg`);
  if (src && !failed) {
    return (
      <span className="tool-badge icon">
        <img
          src={src}
          alt={name}
          className="tool-badge-img"
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      </span>
    );
  }
  return <span className="tool-badge">{name.slice(0, 2).toUpperCase()}</span>;
}

/** 可接管的来源：有真实目录路径（系统包管理器版本 path 为空，走不了接入） */
function adoptable(s: ToolSource): boolean {
  return Boolean(s.path) && s.manager !== "system";
}

interface Props {
  toolRequest?: ToolRequest;
  active?: boolean;
  onConflictCount?: (count: number) => void;
  inventoryChange?: number;
  /** 切到别的 tab（预设区块里给出「装到某个项目」的出口） */
  onNavigate?: Navigate;
}

/** 切换卡副标题：只说清这个运行时现在是什么状态，来源细节留给下方清单。 */
function runtimeSummary(read: CatalogReadState): string {
  if (read.loading) return "读取中…";
  if (read.error) return "读取失败";
  if (!read.snapshot) return "点击查看实例";
  const count = read.snapshot.installations.length;
  return count > 0 ? `${count} 个安装实例` : "未发现安装实例";
}

export default function EnvironmentView({
  onNavigate,
  toolRequest,
  active = true,
  onConflictCount,
  inventoryChange = 0,
}: Props) {
  const [catalogRead, setCatalogRead] = useState<CatalogReadState>({
    snapshot: null,
    loading: false,
    error: null,
  });
  const [pythonRead, setPythonRead] = useState<CatalogReadState>({
    snapshot: null,
    loading: false,
    error: null,
  });
  const [javaRead, setJavaRead] = useState<CatalogReadState>({
    snapshot: null,
    loading: false,
    error: null,
  });
  const target = toolRequest?.pane ?? "runtime";
  const pane = pageOf(target);
  const [detailTool, setDetailTool] = useState<"node" | "python" | "java" | "managed">(
    target === "python" || target === "java" || target === "managed" ? target : "node",
  );
  const [softwareVisited, setSoftwareVisited] = useState(pane === "software");
  const [doctorVisited, setDoctorVisited] = useState(pane === "doctor");
  const [pythonVisited, setPythonVisited] = useState(false);
  const [javaVisited, setJavaVisited] = useState(false);
  const [pythonFocus, setPythonFocus] = useState(0);
  const [javaFocus, setJavaFocus] = useState(0);
  const [catalogNodeFocus, setCatalogNodeFocus] = useState(0);
  const installSequence = useRef(0);
  const dialogSequence = useRef(0);
  const dialogOwner = useRef<{ toolId: InventoryTool; token: number } | null>(null);
  const [planDialogOwner, setPlanDialogOwner] = useState<InventoryTool | null>(null);
  const [pendingInstall, setPendingInstall] = useState<
    (InventoryInstallRequest & { toolId: InventoryTool }) | null
  >(null);
  const consumedToolIntent = useRef<number | null>(null);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [sources, setSources] = useState<ToolSource[]>([]);
  const [systemSources, setSystemSources] = useState<ToolSource[]>([]);
  const [loading, setLoading] = useState(false);
  const managedExpanded = detailTool === "managed";
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const refreshGeneration = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [installFor, setInstallFor] = useState<ToolInfo | null>(null);
  // 全局环境变量快照：供环境变量区块使用；快照重建会改写 [env]，需重新加载
  const [envSnap, setEnvSnap] = useState<EnvCenterSnapshot | null>(null);
  const showInventory = useCallback(
    (toolId: InventoryTool, focus = true) => {
      setPendingInstall(null);
      if (pane === "software") onNavigate?.("runtime");
      setDetailTool(toolId);
      if (toolId === "python") {
        setPythonVisited(true);
        if (focus) setPythonFocus((value) => value + 1);
      } else if (focus) {
        setCatalogNodeFocus((value) => value + 1);
      }
    },
    [pane, onNavigate],
  );

  // 菜单与搜索共享目的地。新请求才改变清单选择，离开页面时保留各工具会话。
  useEffect(() => {
    if (!active || !toolRequest || consumedToolIntent.current === toolRequest.id) return;
    consumedToolIntent.current = toolRequest.id;
    if (target === "node" || target === "python") showInventory(target, false);
    if (target === "java") {
      // Java 只有只读清单，不经过安装导航。
      setJavaVisited(true);
      setDetailTool("java");
      setJavaFocus((value) => value + 1);
    }
    if (target === "managed") setDetailTool("managed");
    if (target === "software") setSoftwareVisited(true);
    if (target === "doctor") setDoctorVisited(true);
    if (target !== "runtime") setPendingInstall(null);
  }, [active, target, toolRequest, showInventory]);

  const previewInstall = useCallback(
    (target: InventoryInstallTarget, openerElement?: HTMLElement) => {
      const opener =
        openerElement ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setPendingInstall({ ...target, requestId: ++installSequence.current, opener });
      if (pane === "software") onNavigate?.("runtime");
      setDetailTool(target.toolId);
      if (target.toolId === "python") {
        setPythonVisited(true);
        setPythonFocus((value) => value + 1);
      } else {
        setCatalogNodeFocus((value) => value + 1);
      }
    },
    [pane, onNavigate],
  );
  const installRequestHandled = useCallback((requestId: number) => {
    setPendingInstall((current) => (current?.requestId === requestId ? null : current));
  }, []);
  const claimPlanDialog = useCallback((toolId: InventoryTool) => {
    // 同步占用，防止同一轮渲染内两个面板都看到空 owner 并打开 portal。
    if (dialogOwner.current) return null;
    const token = ++dialogSequence.current;
    dialogOwner.current = { toolId, token };
    setPlanDialogOwner(toolId);
    return token;
  }, []);
  const releasePlanDialog = useCallback((toolId: InventoryTool, token: number) => {
    if (dialogOwner.current?.toolId !== toolId || dialogOwner.current.token !== token) return;
    dialogOwner.current = null;
    setPlanDialogOwner(null);
  }, []);
  // 安装通道唯一实例挂在页面级：「装到整机」与「快照重建」共用 busy 状态实现互斥，
  // 也保证切 tab 不会丢掉进行中的流式安装
  const machineInstall = useMachineInstall();
  // 快照重建占用安装通道中（由 SnapshotPanel 上报）
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [envError, setEnvError] = useState("");
  const [envPending, setEnvPending] = useState(false);
  // 重建或保存可能在切页后才完成，由当前页面决定重新读取详情还是只更新冲突数。
  const [envRevision, reloadEnv] = useReducer((value: number) => value + 1, 0);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const details = pane === "env";
    async function readEnv() {
      setEnvPending(details);
      setEnvError("");
      try {
        if (!details) {
          const count = await envCenterConflictCount();
          if (!cancelled) onConflictCount?.(count);
          return;
        }
        const snapshot = await envCenterList();
        if (!cancelled) {
          setEnvSnap(snapshot);
          onConflictCount?.(snapshot.conflicts.length);
        }
      } catch (e) {
        if (!cancelled) {
          onConflictCount?.(0);
          setEnvError(errorMessage(e));
        }
      } finally {
        if (!cancelled) setEnvPending(false);
      }
    }
    void readEnv();
    return () => {
      cancelled = true;
    };
  }, [active, pane, envRevision, onConflictCount]);

  const refresh = useCallback(async () => {
    const generation = ++refreshGeneration.current;
    const current = () => generation === refreshGeneration.current;
    setLoading(true);
    setError(null);
    const failed = (label: string, error: unknown) => {
      if (current())
        setError((previous) =>
          [previous, `${label}：${errorMessage(error)}`].filter(Boolean).join("；"),
        );
    };
    // 兼容入口独立发布成功来源，mise 失败不吞掉已读取的外部运行时。
    await Promise.allSettled([
      listTools()
        .then((result) => {
          if (current()) setTools(result);
        })
        .catch((error) => failed("mise 读取失败，保留上次数据", error)),
      detectToolSources()
        .then((result) => {
          if (current()) setSources(result);
        })
        .catch((error) => failed("外部来源读取失败，保留上次数据", error)),
      readEnvInfo({ force: true })
        .then(async (env) => {
          const supported = new Set([...KNOWN_RUNTIMES]);
          const managers = env.pkg
            .filter((pkg) => pkg.available && pkg.name !== "brew")
            .map((pkg) => pkg.name);
          if (current())
            setSystemSources((previous) =>
              previous.filter((source) => managers.includes(source.manager)),
            );
          await Promise.allSettled(
            managers.map(async (manager) => {
              try {
                const packages = await detectSystemVersions(manager);
                if (!current()) return;
                const result: ToolSource[] = packages
                  .filter((pkg) => supported.has(pkg.tool ?? pkg.name))
                  .map((pkg) => ({
                    tool: pkg.tool ?? pkg.name,
                    packageId: pkg.name,
                    version: pkg.version ?? "",
                    manager,
                    path: "",
                  }));
                setSystemSources((previous) => [
                  ...previous.filter((source) => source.manager !== manager),
                  ...result,
                ]);
              } catch (error) {
                failed(`${manager} 读取失败，保留上次数据`, error);
              }
            }),
          );
        })
        .catch((error) => failed("渠道信息读取失败，保留上次数据", error)),
    ]);
    if (current()) setLoading(false);
  }, []);

  useEffect(() => {
    if (active && pane === "runtime" && managedExpanded) void refresh();
    return () => {
      refreshGeneration.current += 1;
    };
  }, [refresh, active, pane, managedExpanded]);

  async function handleActivate(tool: string, version: string, global: boolean) {
    setBusy(`${tool}@${version}`);
    setNotice(null);
    try {
      await useVersion(tool, version, global);
      setInventoryRevision((revision) => revision + 1);
      setNotice(global ? `已把 ${tool} 全局默认设为 ${version}` : "已在当前项目启用该版本");
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function handleUninstall(tool: string, version: string) {
    setBusy(`${tool}@${version}`);
    setNotice(null);
    try {
      if (
        !(await confirmWrite(`将从 mise 卸载 ${tool}@${version}，依赖此版本的项目可能无法启动。`, {
          title: "卸载版本",
          okLabel: "卸载",
        }))
      )
        return;
      await uninstallVersion(tool, version);
      setInventoryRevision((revision) => revision + 1);
      setNotice("卸载完成");
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  /** 一键接管：外部渠道（nvm/pyenv/asdf/brew 等）版本直接接入 mise，后端自动选策略并校验回滚 */
  async function handleAdopt(s: ToolSource) {
    setBusy(`${s.tool}@${s.version}`);
    setNotice(null);
    try {
      if (
        !(await confirmWrite(
          `将 ${s.manager} 的 ${s.tool}@${s.version} 接入 mise。\n来源目录 ${s.path}`,
          { title: "接管版本", okLabel: "接管" },
        ))
      )
        return;
      await managedAdopt(s.tool, s.version, s.manager, s.path);
      setInventoryRevision((revision) => revision + 1);
      setNotice(
        `已接管 ${s.tool}@${s.version}（${s.manager} → mise）；来源变化时请在环境健康中显式修复`,
      );
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  /** 原生卸载其他渠道（brew/系统包管理器）安装的环境 */
  async function uninstallExternal(tool: string, s: ToolSource) {
    setBusy(`${tool}@${s.version}`);
    setNotice(null);
    try {
      const packageId = s.packageId ?? s.tool;
      if (
        !(await confirmWrite(
          `将通过 ${s.manager} 卸载整个软件包 ${packageId}，依赖此软件包的项目可能无法启动。`,
          { title: "卸载软件包", okLabel: "卸载" },
        ))
      )
        return;
      await uninstallSystemPackage(s.manager, packageId);
      setInventoryRevision((revision) => revision + 1);
      setNotice(`已卸载 ${tool}（${s.manager}）`);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  // 其他工具托管 -> 按工具聚合
  const externalByTool = new Map<string, ToolSource[]>();
  for (const s of [...sources, ...systemSources]) {
    const list = externalByTool.get(s.tool) || [];
    list.push(s);
    externalByTool.set(s.tool, list);
  }
  // 展示卡片：mise 已装 + 仅其他渠道托管；排序 mise 已装在前，组内按名称
  const cards: ToolInfo[] = [
    ...tools.filter((t) => t.versions.length > 0),
    ...[...externalByTool.keys()]
      .filter((n) => !tools.some((t) => t.name === n && t.versions.length > 0))
      .sort()
      .map((name) => ({ name, versions: [], active_versions: [] })),
  ].sort((a, b) => {
    const r = (b.versions.length > 0 ? 1 : 0) - (a.versions.length > 0 ? 1 : 0);
    return r !== 0 ? r : a.name.localeCompare(b.name);
  });

  return (
    <div className="view tools-view">
      <WorkspaceHeader
        page={pane}
        description={pane === "doctor" ? "修复前请核对检查结果。" : undefined}
        actions={
          pane === "runtime" ? (
            <Button variant="outline" size="sm" onClick={() => onNavigate?.("software")}>
              <Download size={15} />
              安装软件
            </Button>
          ) : undefined
        }
      />

      <div className="tools-pane" hidden={pane !== "runtime"}>
        {/* 实例优先：先用工具切换器选择运行时，再看下方实机清单 */}
        <WorkspaceChoices label="选择运行时清单">
          {(["node", "python"] as const).map((tool) => (
            <WorkspaceChoice
              key={tool}
              data-runtime-switch={tool}
              label={tool === "node" ? "Node.js" : "Python"}
              selected={detailTool === tool}
              aria-controls={tool === "node" || pythonVisited ? "runtime-" + tool : undefined}
              onClick={() => showInventory(tool, false)}
              icon={
                <img
                  width={24}
                  height={24}
                  alt=""
                  src={tool === "node" ? "/tools/nodejs.svg" : "/tools/python.svg"}
                />
              }
              summary={runtimeSummary(tool === "node" ? catalogRead : pythonRead)}
            />
          ))}
          <WorkspaceChoice
            data-runtime-switch="java"
            label="Java"
            selected={detailTool === "java"}
            aria-controls={javaVisited ? "runtime-java" : undefined}
            onClick={() => {
              setPendingInstall(null);
              setJavaVisited(true);
              setDetailTool("java");
              setJavaFocus((value) => value + 1);
            }}
            icon={<img width={24} height={24} alt="" src="/tools/java.svg" />}
            summary={runtimeSummary(javaRead)}
          />
          <WorkspaceChoice
            label="切换与接管"
            icon={<Layers />}
            selected={managedExpanded}
            aria-controls="runtime-managed"
            onClick={() => {
              setPendingInstall(null);
              setDetailTool("managed");
            }}
            summary={
              loading && managedExpanded
                ? "读取中…"
                : cards.length
                  ? cards.length + " 个运行时"
                  : "mise 与外部来源"
            }
          />
        </WorkspaceChoices>
        <div id="runtime-node" hidden={detailTool !== "node"}>
          <NodeInventoryPanel
            active={active && pane === "runtime" && detailTool === "node"}
            focusRequest={catalogNodeFocus}
            onReadState={setCatalogRead}
            refreshRequest={inventoryRevision + inventoryChange}
            installRequest={pendingInstall?.toolId === "node" ? pendingInstall : undefined}
            onInstallRequestHandled={installRequestHandled}
            planDialogOwner={planDialogOwner}
            claimPlanDialog={claimPlanDialog}
            releasePlanDialog={releasePlanDialog}
          />
        </div>
        {pythonVisited && (
          <div id="runtime-python" hidden={detailTool !== "python"}>
            <Suspense fallback={<p role="status">正在加载 Python 清单…</p>}>
              <PythonInventoryPanel
                active={active && pane === "runtime" && detailTool === "python"}
                focusRequest={pythonFocus}
                refreshRequest={inventoryRevision + inventoryChange}
                onReadState={setPythonRead}
                installRequest={pendingInstall?.toolId === "python" ? pendingInstall : undefined}
                onInstallRequestHandled={installRequestHandled}
                planDialogOwner={planDialogOwner}
                claimPlanDialog={claimPlanDialog}
                releasePlanDialog={releasePlanDialog}
              />
            </Suspense>
          </div>
        )}
        {javaVisited && (
          <div id="runtime-java" hidden={detailTool !== "java"}>
            <Suspense fallback={<p role="status">正在加载 Java 清单…</p>}>
              <JavaInventoryPanel
                active={active && pane === "runtime" && detailTool === "java"}
                focusRequest={javaFocus}
                refreshRequest={inventoryRevision + inventoryChange}
                onReadState={setJavaRead}
              />
            </Suspense>
          </div>
        )}
        <section
          className="runtime-management"
          id="runtime-managed"
          hidden={!managedExpanded}
          aria-label="版本管理"
        >
          {error && (
            <Notice tone="error" onDismiss={() => setError(null)}>
              {error}
            </Notice>
          )}
          {notice && (
            <Notice tone="success" onDismiss={() => setNotice(null)}>
              {notice}
            </Notice>
          )}

          <div className="runtime-management-toolbar">
            <h3 className="runtime-subsection">已安装的运行时</h3>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || !!busy}
              onClick={() => void refresh()}
            >
              <RefreshCw size={14} aria-hidden="true" />
              {loading ? "读取中…" : "刷新运行时"}
            </Button>
          </div>
          {loading && cards.length === 0 ? (
            <StateBlock size="md">正在读取环境…</StateBlock>
          ) : cards.length === 0 ? (
            <StateBlock size="md">
              {error
                ? "读取未完成，安装情况未知。可重试读取管理列表。"
                : "没有发现已安装的运行时。可从「软件安装」选择工具和渠道。"}
            </StateBlock>
          ) : (
            <div className="tool-grid">
              {cards.map((tool) => {
                const isOpen = expanded === tool.name;
                const activeSet = new Set(tool.active_versions);
                const ext = externalByTool.get(tool.name) ?? [];
                const adoptableExt = ext.filter(adoptable);
                const isInstalled = tool.versions.length > 0;
                const isManaged = !isInstalled && ext.length > 0;
                // 头部快捷能力：单版本未设全局 → 设为全局；唯一可接管来源 → 一键接管
                const quickSetGlobal =
                  tool.versions.length === 1 && tool.active_versions.length === 0;
                const quickAdopt = !isInstalled && adoptableExt.length === 1;
                return (
                  <div className={`tool-card ${isOpen ? "open" : ""}`} key={tool.name}>
                    <div className="managed-tool-row">
                      <button
                        className="tool-card-head"
                        aria-expanded={isOpen}
                        onClick={() => setExpanded(isOpen ? null : tool.name)}
                      >
                        <ToolBadge name={tool.name} />
                        <span className="tool-name">{tool.name}</span>
                        <span
                          className={`pill state ${isInstalled ? "active" : isManaged ? "managed" : "uninstalled"}`}
                        >
                          {isInstalled ? "已安装" : isManaged ? "仅托管" : "未安装"}
                        </span>
                        {tool.active_versions.length > 0 && (
                          <span className="pill active">
                            当前 {tool.active_versions.join(", ")}
                          </span>
                        )}
                        <span className="tool-count">{tool.versions.length} 个版本</span>
                        <ChevronDown size={16} className="chevron" aria-hidden="true" />
                      </button>
                      {quickSetGlobal && (
                        <Button
                          variant="default"
                          size="xs"
                          disabled={!!busy}
                          onClick={() => handleActivate(tool.name, tool.versions[0].version, true)}
                          title="把唯一已装版本设为全局默认"
                        >
                          设为全局
                        </Button>
                      )}
                      {quickAdopt && (
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={!!busy}
                          onClick={() => handleAdopt(adoptableExt[0])}
                          title={`${adoptableExt[0].manager} 的 ${tool.name}@${adoptableExt[0].version} 接入 mise`}
                        >
                          一键接管
                        </Button>
                      )}
                    </div>

                    {isOpen && (
                      <div className="tool-card-body">
                        <div className="version-list">
                          {tool.versions.length === 0 && (
                            <StateBlock size="sm">
                              {ext.length
                                ? `由 ${[...new Set(ext.map((s) => s.manager))].join(", ")} 托管 · ${
                                    KNOWN_RUNTIMES.includes(tool.name)
                                      ? "尚未用 mise 安装"
                                      : "无法用 mise 安装"
                                  }`
                                : "尚未安装版本"}
                            </StateBlock>
                          )}
                          {tool.versions.map((v) => {
                            const isActive = activeSet.has(v.version);
                            return (
                              <div className="version-row" key={v.version}>
                                <div className="version-info">
                                  <span className="version-no">{v.version}</span>
                                  {isActive && <span className="pill active small">当前</span>}
                                  {v.requested_version && v.requested_version !== v.version && (
                                    <span className="pill muted small">{v.requested_version}</span>
                                  )}
                                </div>
                                <div className="version-actions">
                                  <Button
                                    size="xs"
                                    variant="secondary"
                                    disabled={!!busy || isActive}
                                    onClick={() => handleActivate(tool.name, v.version, true)}
                                    title={isActive ? "此版本已是全局默认" : "设为全局默认版本"}
                                  >
                                    {isActive ? "全局" : "设为全局"}
                                  </Button>
                                  <Button
                                    variant="danger"
                                    size="xs"
                                    disabled={!!busy}
                                    onClick={() => handleUninstall(tool.name, v.version)}
                                  >
                                    卸载
                                  </Button>
                                </div>
                              </div>
                            );
                          })}
                          {/* 其他渠道已装版本：按版本去重展示；可接管的给一键接管，卸载按钮按管理器去重 */}
                          {[
                            ...(() => {
                              const by = new Map<string, ToolSource[]>();
                              ext.forEach((s) => {
                                const k = s.version;
                                const arr = by.get(k) || [];
                                arr.push(s);
                                by.set(k, arr);
                              });
                              return by;
                            })().entries(),
                          ].map(([version, list]) => {
                            const adoptTargets = list.filter(adoptable);
                            const uniqUninstall = [
                              ...new Map(
                                list
                                  .filter((s) =>
                                    ["brew", "winget", "apt", "pacman"].includes(s.manager),
                                  )
                                  .map((s) => [s.manager, s]),
                              ).values(),
                            ];
                            return (
                              <div className="version-row" key={`${version}-ext`}>
                                <div className="version-info">
                                  <span className="version-no">{version || "?"}</span>
                                  {[...new Set(list.map((s) => s.manager))].map((mgr) => (
                                    <span className="pill channel small" key={mgr}>
                                      {mgr}
                                    </span>
                                  ))}
                                  <span className="pill muted small">其他渠道</span>
                                </div>
                                <div className="version-actions">
                                  {adoptTargets.map((s) => (
                                    <Button
                                      variant="secondary"
                                      size="xs"
                                      key={`adopt-${s.manager}`}
                                      disabled={!!busy}
                                      onClick={() => handleAdopt(s)}
                                      title={`把 ${s.manager} 的该版本接入 mise（自动选策略并校验）`}
                                    >
                                      一键接管
                                    </Button>
                                  ))}
                                  {uniqUninstall.map((s) => (
                                    <Button
                                      variant="danger"
                                      size="xs"
                                      key={s.manager}
                                      disabled={!!busy}
                                      onClick={() => uninstallExternal(tool.name, s)}
                                      title={`通过 ${s.manager} 卸载 ${s.packageId ?? s.tool}`}
                                    >
                                      卸载（{s.manager}）
                                    </Button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        {KNOWN_RUNTIMES.includes(tool.name) && (
                          <Button
                            variant="secondary"
                            className="w-full"
                            disabled={!!busy}
                            onClick={() => setInstallFor(tool)}
                          >
                            <Plus size={14} aria-hidden="true" />
                            安装其他版本
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
      <div hidden={pane !== "doctor"}>
        {(doctorVisited || pane === "doctor") && (
          <DoctorPanel
            active={active && pane === "doctor"}
            onFixed={() => setInventoryRevision((n) => n + 1)}
          />
        )}
      </div>
      <div className="tools-pane" hidden={pane !== "software"}>
        {(softwareVisited || pane === "software") && (
          <Suspense fallback={<p role="status">正在加载软件目录…</p>}>
            <SoftwareView
              searchRequest={toolRequest}
              active={active && pane === "software"}
              onInventoryChanged={() => setInventoryRevision((n) => n + 1)}
              onShowInventory={showInventory}
              onPreviewInstall={previewInstall}
            />
          </Suspense>
        )}
      </div>
      <div className="tools-pane" hidden={pane !== "env"}>
        <EnvPanel snap={envSnap} reload={reloadEnv} readError={envError} loading={envPending} />
      </div>

      <div hidden={pane !== "preset"}>
        <Tabs
          className="preset-sections"
          value={target === "snapshot" ? "snapshot" : "preset"}
          onValueChange={(value) => onNavigate?.(value === "snapshot" ? "snapshot" : "preset")}
        >
          <WorkspaceChoiceTabs aria-label="预设与快照">
            <WorkspaceChoiceTab value="preset" label="环境预设" icon={<Layers />} />
            <WorkspaceChoiceTab value="snapshot" label="整机快照" icon={<Camera />} />
          </WorkspaceChoiceTabs>
          <TabsContent
            forceMount
            value="preset"
            className="tools-pane"
            hidden={target === "snapshot"}
          >
            {/* 整机搭建：选一套配方装到整机，不依赖任何项目 */}
            <MachinePresetSection
              onNavigate={onNavigate}
              installApi={machineInstall}
              channelBusy={restoreBusy}
              sharePreviewActive={active && target === "preset"}
            />
          </TabsContent>
          <TabsContent
            forceMount
            value="snapshot"
            className="tools-pane"
            hidden={target !== "snapshot"}
          >
            <SnapshotPanel
              versionPreviewActive={active && target === "snapshot"}
              onRestored={() => {
                setInventoryRevision((revision) => revision + 1);
                reloadEnv();
              }}
              machineInstallBusy={machineInstall.installBusy}
              onRestoreBusyChange={setRestoreBusy}
            />
          </TabsContent>
        </Tabs>
      </div>

      {installFor && (
        <InstallDialog
          tool={installFor}
          external={externalByTool.get(installFor.name)}
          onClose={() => setInstallFor(null)}
          onDone={async (message) => {
            setInventoryRevision((revision) => revision + 1);
            await refresh();
            setNotice(message);
          }}
        />
      )}
    </div>
  );
}
