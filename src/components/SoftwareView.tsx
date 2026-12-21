import { SearchBinding } from "./WorkspaceSearch";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  LoaderCircle,
  LayoutGrid,
  Package,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import {
  CAT_KEYS_ALL,
  KNOWN_RUNTIMES,
  SOFTWARE,
  TOOL_ICON_PATHS,
  categoryOf,
} from "../data/catalog";
import {
  detectSystemInstalled,
  errorMessage,
  installSystemPackage,
  listTools,
  packageCatalog,
  type ProviderPackage,
  onSysInstallProgress,
  type ToolInfo,
} from "../api";
import InstallDialog from "./InstallDialog";
import type { ToolRequest } from "../lib/nav";
import { confirmWrite } from "../lib/confirm";
import { readEnvInfo } from "../lib/envInfo";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import "./SoftwareView.css";
import { StateBlock } from "./ui/state-block";
import { findCatalogTool, readToolCatalog } from "../lib/toolCatalogCache";
import type { CatalogTool, EntrySupport, ToolCatalog } from "../api/toolCatalog";
import type {
  InstallProvider,
  InventoryInstallTarget,
  InventoryTool,
} from "../lib/inventoryNavigation";
import { Button } from "./ui/button";
import { WorkspaceChoice, WorkspaceChoices } from "./ui/workspace-choices";
import "./ui/sheet.css";

type LoadState = { status: "loading" | "ready" | "error"; error?: string };
type CopyFeedback = { ok: boolean; message: string; command: string };

function inventoryTool(name: string): InventoryTool | undefined {
  if (["node", "nodejs", "node.js"].includes(name.toLowerCase())) return "node";
  if (name.toLowerCase() === "python") return "python";
}

function isInstallProvider(provider: string): provider is InstallProvider {
  return ["mise", "brew", "pyenv", "uv"].includes(provider);
}

function useCopyFeedback() {
  const [feedback, setFeedback] = useState<CopyFeedback | null>(null);
  const attempt = useRef(0);
  const copy = async (pkg: ProviderPackage) => {
    const id = ++attempt.current;
    const command = pkgCommand(pkg);
    setFeedback(null);
    try {
      await navigator.clipboard.writeText(command);
      if (id === attempt.current)
        setFeedback({
          ok: true,
          message: `已复制 ${pkg.tool} 的 ${pkg.manager} 安装命令`,
          command,
        });
    } catch {
      if (id === attempt.current)
        setFeedback({ ok: false, message: "复制失败，请手动选择下方命令复制", command });
    }
  };
  return { feedback, copy, dismiss: () => setFeedback(null) };
}

function CopyNotice({
  feedback,
  onDismiss,
}: {
  feedback: CopyFeedback | null;
  onDismiss: () => void;
}) {
  if (!feedback) return null;
  return (
    <div
      className={`support-notice ${feedback.ok ? "support-notice-success" : "support-notice-error"}`}
      role={feedback.ok ? "status" : "alert"}
    >
      {feedback.ok ? (
        <Check size={16} aria-hidden="true" />
      ) : (
        <AlertCircle size={16} aria-hidden="true" />
      )}
      <div className="support-notice-copy">
        <span>{feedback.message}</span>
        {!feedback.ok && <code className="support-copy-command">{feedback.command}</code>}
      </div>
      <button
        type="button"
        className="support-icon-button"
        onClick={onDismiss}
        aria-label="关闭复制提示"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

function RetryNotice({
  title,
  error,
  onRetry,
  disabled = false,
}: {
  title: string;
  error?: string;
  onRetry: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="support-notice support-notice-error" role="alert">
      <AlertCircle size={16} aria-hidden="true" />
      <div className="support-notice-copy">
        <strong>{title}</strong>
        {error && <span>{error}</span>}
      </div>
      <button type="button" className="support-text-button" disabled={disabled} onClick={onRetry}>
        <RefreshCw size={13} aria-hidden="true" />
        重试
      </button>
    </div>
  );
}

/** 官方下载和包管理器命令都保留在渠道弹窗中。 */
export function ChannelDialog({
  name,
  url,
  desc,
  available,
  packages,
  channelState = { status: "ready" },
  onRetry,
  onClose,
}: {
  name: string;
  url?: string;
  desc?: string;
  available: Set<string>;
  packages: ProviderPackage[];
  channelState?: LoadState;
  onRetry?: () => void;
  onClose: () => void;
}) {
  const { feedback, copy, dismiss } = useCopyFeedback();
  const channels = packages.filter((pkg) => pkg.tool === name && available.has(pkg.manager));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[460px] p-0">
        <div className="dialog-head">
          <DialogTitle>{name}</DialogTitle>
        </div>
        <div className="dialog-body">
          <DialogDescription className="dialog-tip">
            {desc || "选择适合你的安装渠道。"}
          </DialogDescription>
          {url && (
            <Button asChild variant="secondary">
              <a href={url} target="_blank" rel="noreferrer">
                前往官方下载
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            </Button>
          )}
          <div className="field-label">通过包管理器安装</div>
          <p className="support-channel-hint">复制命令后，在终端中执行。</p>
          {channelState.status === "loading" && (
            <p className="support-channel-hint" role="status">
              正在检测可用安装渠道…
            </p>
          )}
          {channelState.status === "error" && (
            <RetryNotice
              title="安装渠道暂不可用"
              error={channelState.error}
              onRetry={() => onRetry?.()}
            />
          )}
          {channelState.status === "ready" &&
            (channels.length ? (
              <div className="support-channel-list">
                {channels.map((pkg) => (
                  <button
                    type="button"
                    key={`${pkg.manager}:${pkg.kind}:${pkg.id}`}
                    className="support-channel-command"
                    onClick={() => void copy(pkg)}
                    aria-label={`复制 ${name} 的 ${pkg.manager} 安装命令`}
                  >
                    <span className="support-channel-name">{pkg.manager}</span>
                    <code>{pkgCommand(pkg)}</code>
                    <Copy size={15} aria-hidden="true" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="support-channel-empty">
                未检测到适用于此软件的包管理器。
                {url ? "可通过上方官网安装。" : "请先安装可用的包管理器。"}
              </p>
            ))}
          <CopyNotice feedback={feedback} onDismiss={dismiss} />
        </div>
        <div className="dialog-foot">
          <Button variant="outline" type="button" onClick={onClose}>
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface Item {
  name: string;
  kind: "runtime" | "download";
  cat: string;
  url?: string;
  desc?: string;
}

function SoftIcon({ name }: { name: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="support-tool-icon" aria-hidden="true">
      {failed ? (
        name.slice(0, 2).toUpperCase()
      ) : (
        <img
          src={TOOL_ICON_PATHS[name] || `/tools/${name}.svg`}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

/** 统一目录的接入状态 → 渠道行上的一行短标签（不猜、不夸大）。 */
function planLabel(support: EntrySupport | undefined): string {
  if (!support) return "未接入统一计划";
  if (support.state === "integrated") return "可计划安装";
  if (support.state === "unsupported") return "不支持安装计划";
  return "未接入计划";
}

function Capability({ label, support }: { label: string; support: EntrySupport }) {
  const state =
    support.state === "integrated"
      ? "已接入"
      : support.state === "unsupported"
        ? "不支持"
        : "未接入";
  return (
    <div className="support-capability-row">
      <dt>{label}</dt>
      <dd>
        <span className={`support-capability-state ${support.state}`}>{state}</span>
        <span>{support.reason}</span>
      </dd>
    </div>
  );
}

/** 来源账本按需展开，包含没有系统包安装行的来源；登记能力不代替本次计划核验。 */
function CatalogCapabilities({
  tool,
  toolId,
  onPreviewInstall,
}: {
  tool: CatalogTool;
  toolId?: InventoryTool;
  onPreviewInstall?: (target: InventoryInstallTarget, opener?: HTMLElement) => void;
}) {
  return (
    <details className="support-capabilities">
      <summary aria-label={`查看 ${tool.definition.displayName} 的来源与能力`}>来源与能力</summary>
      <div className="support-capabilities-body">
        <p>已接入表示已有入口，具体目标和执行条件仍需在计划中核对。</p>
        <dl>
          <Capability label="项目核对" support={tool.projectCheck} />
        </dl>
        {tool.channels.map((channel) => (
          <section key={channel.providerId} aria-label={`${channel.providerId} 来源能力`}>
            <h3>{channel.providerId === "path" ? "PATH" : channel.providerId}</h3>
            <dl>
              <Capability label="清单" support={channel.inventory} />
              <Capability label="安装" support={channel.installPlan} />
              <Capability label="卸载" support={channel.uninstallPlan} />
              <Capability label="绑定" support={channel.bindingPlan} />
            </dl>
            {toolId &&
              (channel.providerId === "pyenv" || channel.providerId === "uv") &&
              channel.installPlan.state === "integrated" && (
                <div className="support-catalog-actions">
                  {channel.packages.map((pkg) => (
                    <button
                      type="button"
                      key={pkg.packageId}
                      className="support-text-button"
                      disabled={!onPreviewInstall}
                      onClick={(event) => {
                        if (isInstallProvider(pkg.providerId))
                          onPreviewInstall?.(
                            {
                              toolId,
                              providerId: pkg.providerId,
                              packageId: pkg.packageId,
                            },
                            event.currentTarget,
                          );
                      }}
                      aria-label={`${channel.providerId} 预览计划 ${toolId} ${pkg.packageId}`}
                    >
                      <Download size={12} aria-hidden="true" />
                      预览 {pkg.packageId} 安装计划
                    </button>
                  ))}
                </div>
              )}
          </section>
        ))}
      </div>
    </details>
  );
}

/** 命令展示与实际执行使用同一份规范包标识。 */
function pkgCommand(pkg: ProviderPackage): string {
  if (pkg.manager === "brew") return `brew install --${pkg.kind} ${pkg.id}`;
  if (pkg.manager === "winget") return `winget install --id ${pkg.id} --exact`;
  if (pkg.manager === "apt") return `sudo apt-get install -y ${pkg.id}`;
  return `sudo pacman -S --noconfirm ${pkg.id}`;
}

export default function SoftwareView({
  active = true,
  searchRequest,
  onShowNode,
  onShowInventory,
  onPreviewInstall,
  onInventoryChanged,
}: {
  active?: boolean;
  searchRequest?: ToolRequest;
  onShowNode?: () => void;
  onShowInventory?: (toolId: InventoryTool) => void;
  onPreviewInstall?: (target: InventoryInstallTarget, opener?: HTMLElement) => void;
  onInventoryChanged?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState("全部");
  const [kind, setKind] = useState("all");
  const searchField = useRef<HTMLInputElement>(null);
  const lastSearch = useRef<number | null>(null);
  useEffect(() => {
    if (!active || !searchRequest?.search || lastSearch.current === searchRequest.id) return;
    lastSearch.current = searchRequest.id;
    setQuery(searchRequest.search);
    setCat("全部");
    setKind("all");
    searchField.current?.focus({ preventScroll: true });
  }, [active, searchRequest]);

  const [installFor, setInstallFor] = useState<ToolInfo | null>(null);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [runtimeState, setRuntimeState] = useState<LoadState>({ status: "loading" });
  const [runtimeAttempt, setRuntimeAttempt] = useState(0);
  const [packages, setPackages] = useState<ProviderPackage[]>([]);
  const [catalogState, setCatalogState] = useState<LoadState>({ status: "loading" });
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [available, setAvailable] = useState<Set<string>>(new Set());
  const [envState, setEnvState] = useState<LoadState>({ status: "loading" });
  const [managerStates, setManagerStates] = useState<Record<string, LoadState>>({});
  const [systemAttempt, setSystemAttempt] = useState(0);
  const [sysInstalled, setSysInstalled] = useState<Record<string, Set<string>>>({});
  const [channel, setChannel] = useState<Item | null>(null);
  const [catalog, setCatalog] = useState<ToolCatalog | null>(null);
  const [toolCatalogState, setToolCatalogState] = useState<LoadState>({ status: "loading" });
  const [toolCatalogAttempt, setToolCatalogAttempt] = useState(0);
  const [sysJob, setSysJob] = useState<{
    manager: string;
    name: string;
    jobId: string;
    status: "run" | "ok" | "err";
    line: string;
  } | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  const progressUnlisten = useRef<(() => void) | undefined>(undefined);
  const { feedback, copy, dismiss } = useCopyFeedback();
  const busy = sysJob?.status === "run";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      progressUnlisten.current?.();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setCatalogState({ status: "loading" });
    packageCatalog()
      .then((result) => {
        if (!alive) return;
        setPackages(result);
        setCatalogState({ status: "ready" });
      })
      .catch((error) => {
        if (alive) setCatalogState({ status: "error", error: errorMessage(error) });
      });
    return () => {
      alive = false;
    };
  }, [catalogAttempt]);

  // 成功目录按会话复用；失败可独立重试，保留兼容渠道并显式说明能力暂不可用
  useEffect(() => {
    if (!active) return;
    let alive = true;
    setToolCatalogState({ status: "loading" });
    readToolCatalog()
      .then((value) => {
        if (!alive) return;
        setCatalog(value);
        setToolCatalogState({ status: "ready" });
      })
      .catch((error) => {
        if (alive) setToolCatalogState({ status: "error", error: errorMessage(error) });
      });
    return () => {
      alive = false;
    };
  }, [active, toolCatalogAttempt]);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    setRuntimeState({ status: "loading" });
    listTools()
      .then((result) => {
        if (!alive) return;
        setTools(result);
        setRuntimeState({ status: "ready" });
      })
      .catch((error) => {
        if (alive) setRuntimeState({ status: "error", error: errorMessage(error) });
      });
    return () => {
      alive = false;
    };
  }, [active, runtimeAttempt]);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    setEnvState({ status: "loading" });
    setManagerStates({});
    readEnvInfo({ force: systemAttempt > 0 })
      .then(async (env) => {
        if (!alive) return;
        const managers = env.pkg.filter((pkg) => pkg.available).map((pkg) => pkg.name);
        setAvailable(new Set(managers));
        setManagerStates(
          Object.fromEntries(managers.map((manager) => [manager, { status: "loading" }])),
        );
        setEnvState({ status: "ready" });
        await Promise.all(
          managers.map(async (manager) => {
            try {
              const names = await detectSystemInstalled(manager);
              if (!alive) return;
              setSysInstalled((previous) => ({
                ...previous,
                [manager]: new Set(names.map((name) => name.toLowerCase())),
              }));
              setManagerStates((previous) => ({ ...previous, [manager]: { status: "ready" } }));
            } catch (error) {
              if (alive)
                setManagerStates((previous) => ({
                  ...previous,
                  [manager]: { status: "error", error: errorMessage(error) },
                }));
            }
          }),
        );
      })
      .catch((error) => {
        if (alive) setEnvState({ status: "error", error: errorMessage(error) });
      });
    return () => {
      alive = false;
    };
  }, [active, systemAttempt]);

  const doInstall = async (pkg: ProviderPackage) => {
    const support = findCatalogTool(catalog, pkg.tool)?.channels.find(
      (channel) => channel.providerId === pkg.manager,
    )?.installPlan;
    // Node/Python 只有明确未接入计划的来源可以走兼容写入，未知或已接入能力不得回退。
    if (
      inventoryTool(pkg.tool) &&
      (toolCatalogState.status !== "ready" || !support || support.state === "integrated")
    )
      return;
    if (
      running.current ||
      catalogState.status !== "ready" ||
      envState.status !== "ready" ||
      managerStates[pkg.manager]?.status !== "ready" ||
      sysInstalled[pkg.manager]?.has(pkg.id.toLowerCase())
    )
      return;
    running.current = true;
    const jobId = crypto.randomUUID();
    const base = { manager: pkg.manager, name: pkg.id, jobId };
    let unlisten: (() => void) | undefined;
    try {
      if (
        !(await confirmWrite(`将通过 ${pkg.manager} 直接安装 ${pkg.id}。\n${pkgCommand(pkg)}`, {
          title: "确认安装软件包",
          okLabel: "安装",
        })) ||
        !mounted.current
      )
        return;
      setSysJob({ ...base, status: "run", line: "正在准备安装…" });
      try {
        unlisten = await onSysInstallProgress((progress) => {
          if (mounted.current && progress.jobId === jobId)
            setSysJob((previous) =>
              previous?.jobId === jobId && previous.status === "run"
                ? { ...previous, line: progress.line }
                : previous,
            );
        });
        progressUnlisten.current = unlisten;
      } catch {
        if (mounted.current)
          setSysJob({ ...base, status: "run", line: "实时日志暂不可用，正在等待安装结果…" });
      }
      if (!mounted.current) return;
      await installSystemPackage(pkg.manager, pkg.id, pkg.kind, jobId);
      if (!mounted.current) return;
      onInventoryChanged?.();
      setSysJob({ ...base, status: "ok", line: "安装完成，正在重新检测本机状态。" });
      setSystemAttempt((value) => value + 1);
      setRuntimeAttempt((value) => value + 1);
    } catch (error) {
      if (mounted.current) setSysJob({ ...base, status: "err", line: errorMessage(error) });
    } finally {
      running.current = false;
      unlisten?.();
      progressUnlisten.current = undefined;
    }
  };

  const items = useMemo<Item[]>(
    () => [
      ...KNOWN_RUNTIMES.map((name): Item => ({ name, kind: "runtime", cat: categoryOf(name) })),
      ...SOFTWARE.map((item): Item => ({ ...item, kind: "download", cat: categoryOf(item.name) })),
    ],
    [],
  );
  const packagesByTool = useMemo(() => {
    const byTool = new Map<string, ProviderPackage[]>();
    packages.forEach((pkg) => byTool.set(pkg.tool, [...(byTool.get(pkg.tool) || []), pkg]));
    return byTool;
  }, [packages]);
  const toolsByName = useMemo(() => new Map(tools.map((tool) => [tool.name, tool])), [tools]);
  const searchWords = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = items.filter((item) => {
    if (cat !== "全部" && item.cat !== cat) return false;
    if (kind !== "all" && item.kind !== kind) return false;
    const searchable = [
      item.name,
      item.desc || "",
      ...(findCatalogTool(catalog, item.name)?.definition.aliases ?? []),
      item.cat,
      ...(packagesByTool.get(item.name) || []).flatMap((pkg) => [pkg.manager, pkg.id]),
    ]
      .join(" ")
      .toLowerCase();
    return searchWords.every(
      (word) =>
        searchable.includes(word) ||
        (inventoryTool(word) === "node" && inventoryTool(item.name) === "node"),
    );
  });
  const clearFilters = () => {
    setQuery("");
    setCat("全部");
    setKind("all");
  };
  const kindCounts = {
    all: items.length,
    runtime: items.filter((item) => item.kind === "runtime").length,
    download: items.filter((item) => item.kind === "download").length,
  };
  const refreshing =
    runtimeState.status === "loading" ||
    envState.status === "loading" ||
    Object.values(managerStates).some((state) => state.status === "loading");
  const refresh = () => {
    setRuntimeAttempt((value) => value + 1);
    setSystemAttempt((value) => value + 1);
    if (catalogState.status === "error") setCatalogAttempt((value) => value + 1);
    if (toolCatalogState.status === "error") setToolCatalogAttempt((value) => value + 1);
  };
  const channelState: LoadState =
    catalogState.status === "error"
      ? catalogState
      : envState.status === "error"
        ? envState
        : catalogState.status === "loading" || envState.status === "loading"
          ? { status: "loading" }
          : { status: "ready" };

  return (
    <>
      <WorkspaceChoices label="选择工具类型">
        <WorkspaceChoice
          label="全部工具"
          icon={<LayoutGrid />}
          summary={`${kindCounts.all} 个`}
          selected={kind === "all"}
          aria-controls="software-catalog"
          onClick={() => setKind("all")}
        />
        <WorkspaceChoice
          label="运行时"
          icon={<Terminal />}
          summary={`${kindCounts.runtime} 个 · mise 管理`}
          selected={kind === "runtime"}
          aria-controls="software-catalog"
          onClick={() => setKind("runtime")}
        />
        <WorkspaceChoice
          label="软件"
          icon={<Package />}
          summary={`${kindCounts.download} 个 · 官方下载`}
          selected={kind === "download"}
          aria-controls="software-catalog"
          onClick={() => setKind("download")}
        />
      </WorkspaceChoices>

      <section className="sheet support-view" id="software-catalog" aria-label="软件目录">
        <div className="sheet-head">
          <h2>软件目录</h2>
          <div className="sheet-actions">
            <SearchBinding
              scope="software"
              label="搜索支持的软件或运行时"
              placeholder="搜索名称、用途或安装渠道…"
              value={query}
              change={setQuery}
              standaloneClass="support-search-field"
              inputRef={searchField}
            />
            <select
              className="input support-kind-filter"
              aria-label="工具分类"
              value={cat}
              onChange={(event) => setCat(event.target.value)}
            >
              <option value="全部">全部分类</option>
              {CAT_KEYS_ALL.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
            <Button
              variant="outline"
              size="sm"
              className="support-refresh"
              type="button"
              onClick={refresh}
              disabled={busy || refreshing}
            >
              <RefreshCw
                size={14}
                className={refreshing ? "support-spinning" : undefined}
                aria-hidden="true"
              />
              {refreshing ? "检测中" : "刷新状态"}
            </Button>
          </div>
        </div>

        <div className="sheet-body">
          {toolCatalogState.status === "loading" && (
            <p className="support-channel-hint" role="status">
              正在读取工具能力…
            </p>
          )}
          {toolCatalogState.status === "error" && (
            <RetryNotice
              title="工具能力读取失败"
              error={toolCatalogState.error}
              onRetry={() => setToolCatalogAttempt((value) => value + 1)}
            />
          )}
          {catalogState.status === "error" && (
            <RetryNotice
              title="安装渠道加载失败"
              error={catalogState.error}
              onRetry={() => setCatalogAttempt((value) => value + 1)}
              disabled={busy}
            />
          )}
          {runtimeState.status === "error" && (
            <RetryNotice
              title="运行时安装状态检测失败"
              error={runtimeState.error}
              onRetry={() => setRuntimeAttempt((value) => value + 1)}
              disabled={busy}
            />
          )}
          {envState.status === "error" && (
            <RetryNotice
              title="包管理器检测失败"
              error={envState.error}
              onRetry={() => setSystemAttempt((value) => value + 1)}
              disabled={busy}
            />
          )}
          {Object.entries(managerStates)
            .filter(([, state]) => state.status === "error")
            .map(([manager, state]) => (
              <RetryNotice
                key={manager}
                title={`${manager} 安装状态检测失败`}
                error={state.error}
                onRetry={() => setSystemAttempt((value) => value + 1)}
                disabled={busy}
              />
            ))}
          <CopyNotice feedback={feedback} onDismiss={dismiss} />

          {sysJob && (
            <div
              className={`support-job support-job-${sysJob.status}`}
              role={sysJob.status === "err" ? "alert" : "status"}
            >
              {busy ? (
                <LoaderCircle size={18} className="support-spinning" aria-hidden="true" />
              ) : sysJob.status === "ok" ? (
                <Check size={18} aria-hidden="true" />
              ) : (
                <AlertCircle size={18} aria-hidden="true" />
              )}
              <div className="support-notice-copy">
                <strong>
                  {sysJob.manager} · {sysJob.name}
                  <span className="support-job-label">
                    {busy ? "安装中" : sysJob.status === "ok" ? "安装完成" : "安装失败"}
                  </span>
                </strong>
                <code>{sysJob.line}</code>
                {busy && <span>安装完成后可继续安装其他工具。</span>}
              </div>
              <button
                type="button"
                className="support-icon-button"
                onClick={() => setSysJob(null)}
                disabled={busy}
                aria-label="关闭安装结果"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="support-result-count">
            <span role="status">
              {catalog && toolCatalogState.status === "ready" && (
                <>{{ macos: "macOS", windows: "Windows", linux: "Linux" }[catalog.platform]} · </>
              )}
              {filtered.length} / {items.length} 个工具
            </span>
            {filtered.length > 0 && (query || kind !== "all" || cat !== "全部") && (
              <Button variant="link" size="xs" onClick={clearFilters}>
                清除筛选
              </Button>
            )}
          </div>

          <div className="support-grid">
            {filtered.map((item) => {
              const toolId = item.kind === "runtime" ? inventoryTool(item.name) : undefined;
              const showInventory = toolId
                ? onShowInventory
                  ? () => onShowInventory(toolId)
                  : toolId === "node"
                    ? onShowNode
                    : undefined
                : undefined;
              const tool = toolsByName.get(item.name);
              const isInstalled =
                runtimeState.status === "ready" &&
                tool?.versions.some((version) => version.installed);
              const runtimeLabel = toolId
                ? "查看本机实例"
                : runtimeState.status === "loading"
                  ? "检测中"
                  : runtimeState.status === "error"
                    ? "状态未知"
                    : isInstalled
                      ? "已安装"
                      : "可安装";
              const channels = (packagesByTool.get(item.name) || []).filter((pkg) =>
                available.has(pkg.manager),
              );
              const catalogTool = findCatalogTool(catalog, item.name);
              const defaultMisePreview =
                toolId &&
                catalogTool?.channels.some(
                  (channel) =>
                    channel.providerId === "mise" && channel.installPlan.state === "integrated",
                );
              return (
                <article className="support-card" key={item.name} aria-label={item.name}>
                  <button
                    type="button"
                    className="support-card-main"
                    onClick={() =>
                      item.kind === "download"
                        ? setChannel(item)
                        : toolId
                          ? showInventory?.()
                          : setInstallFor(
                              tool || { name: item.name, versions: [], active_versions: [] },
                            )
                    }
                    disabled={
                      busy ||
                      (toolId
                        ? !showInventory
                        : item.kind === "runtime" && runtimeState.status !== "ready")
                    }
                    aria-label={
                      item.kind === "download"
                        ? `查看 ${item.name} 的安装渠道`
                        : toolId
                          ? `查看 ${item.name} 的本机实例`
                          : `查看 ${item.name} 的运行时版本`
                    }
                  >
                    <SoftIcon name={item.name} />
                    <span className="support-card-copy">
                      <span className="support-card-name">{item.name}</span>
                      <span className="support-card-description">
                        {toolId ? "实例、路径与验证结果" : item.desc || "mise 运行时"}
                      </span>
                    </span>
                    <ChevronRight className="support-card-arrow" size={16} aria-hidden="true" />
                  </button>
                  <div className="support-card-meta">
                    <span>{item.cat}</span>
                    {item.kind === "runtime" ? (
                      <span
                        className={`support-badge ${isInstalled && !toolId ? "support-badge-installed" : ""}`}
                      >
                        {runtimeLabel}
                      </span>
                    ) : (
                      <span className="support-badge">官方下载</span>
                    )}
                    {catalogTool && <span className="support-badge">统一目录</span>}
                  </div>
                  <div className="support-card-install">
                    {defaultMisePreview && toolId && (
                      <div className="support-card-actions">
                        <button
                          type="button"
                          className="support-text-button"
                          disabled={busy || !onPreviewInstall}
                          onClick={(event) =>
                            onPreviewInstall?.(
                              { toolId, providerId: "mise", packageId: toolId },
                              event.currentTarget,
                            )
                          }
                          aria-label={`mise 预览计划 ${item.name}`}
                        >
                          <Download size={12} aria-hidden="true" />
                          mise 安装预览
                        </button>
                      </div>
                    )}
                    {channelState.status !== "ready" ? (
                      <div className="support-card-state">
                        {channelState.status === "loading" ? "正在加载安装渠道…" : "安装渠道待重试"}
                      </div>
                    ) : channels.length > 0 ? (
                      <div className="support-package-list">
                        {channels.map((pkg) => {
                          const channelSupport = catalogTool?.channels.find(
                            (channel) => channel.providerId === pkg.manager,
                          )?.installPlan;
                          const plan =
                            channelSupport?.state === "integrated" ? "ready" : "readonly";
                          const capabilityUnknown =
                            toolId && (toolCatalogState.status !== "ready" || !channelSupport);
                          const capabilityLabel =
                            toolCatalogState.status === "loading" ? "能力读取中" : "能力未知";
                          const directInstallAllowed =
                            !toolId ||
                            (toolCatalogState.status === "ready" &&
                              channelSupport &&
                              channelSupport.state !== "integrated");
                          const previewTarget: InventoryInstallTarget | undefined =
                            toolId &&
                            !capabilityUnknown &&
                            plan === "ready" &&
                            isInstallProvider(pkg.manager)
                              ? { toolId, providerId: pkg.manager, packageId: pkg.id }
                              : undefined;
                          const state =
                            envState.status !== "ready" ? envState : managerStates[pkg.manager];
                          const isHere =
                            state?.status === "ready" &&
                            sysInstalled[pkg.manager]?.has(pkg.id.toLowerCase());
                          const installing =
                            busy && sysJob.manager === pkg.manager && sysJob.name === pkg.id;
                          const label = capabilityUnknown
                            ? capabilityLabel
                            : previewTarget
                              ? "预览计划"
                              : !directInstallAllowed
                                ? "预览不可用"
                                : installing
                                  ? "安装中"
                                  : state?.status === "error"
                                    ? "检测失败"
                                    : state?.status !== "ready"
                                      ? "检测中"
                                      : isHere
                                        ? "已安装"
                                        : "安装";
                          return (
                            <span
                              className="support-package-item"
                              key={`${pkg.manager}:${pkg.kind}:${pkg.id}`}
                            >
                              <span className="support-package">
                                <button
                                  type="button"
                                  className={`support-package-install ${isHere && !previewTarget ? "support-package-installed" : ""}`}
                                  disabled={
                                    busy ||
                                    (previewTarget
                                      ? !onPreviewInstall
                                      : !directInstallAllowed ||
                                        isHere ||
                                        state?.status !== "ready")
                                  }
                                  onClick={(event) => {
                                    if (previewTarget)
                                      onPreviewInstall?.(previewTarget, event.currentTarget);
                                    else if (directInstallAllowed) void doInstall(pkg);
                                  }}
                                  aria-label={`${pkg.manager} ${label} ${item.name}`}
                                  title={
                                    capabilityUnknown
                                      ? `${pkg.manager} 安装能力尚未确认，请等待目录读取或重试`
                                      : previewTarget
                                        ? `预览 ${pkg.manager} 的 ${pkg.id} 安装计划`
                                        : pkgCommand(pkg)
                                  }
                                >
                                  {installing && !previewTarget ? (
                                    <LoaderCircle
                                      size={12}
                                      className="support-spinning"
                                      aria-hidden="true"
                                    />
                                  ) : isHere && !previewTarget ? (
                                    <Check size={12} aria-hidden="true" />
                                  ) : (
                                    <Download size={12} aria-hidden="true" />
                                  )}
                                  <span>{pkg.manager}</span>
                                  <span className="support-package-state">{label}</span>
                                </button>
                                <button
                                  type="button"
                                  className="support-package-copy"
                                  onClick={() => void copy(pkg)}
                                  aria-label={`复制 ${item.name} 的 ${pkg.manager} 安装命令`}
                                  title="复制安装命令"
                                >
                                  <Copy size={13} aria-hidden="true" />
                                </button>
                              </span>
                              {(catalogTool || toolId) && (
                                <span
                                  className={`support-package-plan ${plan}`}
                                  title={
                                    capabilityUnknown
                                      ? `${pkg.manager} 安装能力尚未确认，请等待目录读取或重试`
                                      : channelSupport?.reason ||
                                        `统一目录尚未收录 ${pkg.manager} 渠道，此处沿用旧版直接安装`
                                  }
                                >
                                  {capabilityUnknown ? capabilityLabel : planLabel(channelSupport)}
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    ) : (
                      !defaultMisePreview && (
                        <div className="support-card-state">
                          {toolId
                            ? "选择实例查看可用计划"
                            : item.kind === "runtime"
                              ? "选择版本安装"
                              : "查看官方下载"}
                        </div>
                      )
                    )}
                  </div>
                  {catalogTool && (
                    <CatalogCapabilities
                      tool={catalogTool}
                      toolId={toolId}
                      onPreviewInstall={busy ? undefined : onPreviewInstall}
                    />
                  )}
                </article>
              );
            })}
          </div>
          {filtered.length === 0 && (
            <StateBlock
              bordered
              icon={Search}
              title="没有找到匹配的工具"
              detail="试试其他名称、用途，或清除当前筛选条件。"
              action={
                <Button variant="outline" type="button" onClick={clearFilters}>
                  清除筛选
                </Button>
              }
            />
          )}
        </div>
      </section>

      {installFor && (
        <InstallDialog
          tool={installFor}
          onClose={() => setInstallFor(null)}
          onDone={() => {
            setInstallFor(null);
            setRuntimeAttempt((value) => value + 1);
            onInventoryChanged?.();
          }}
        />
      )}
      {channel && (
        <ChannelDialog
          name={channel.name}
          url={channel.url}
          desc={channel.desc}
          available={available}
          packages={packages}
          channelState={channelState}
          onRetry={() => {
            if (catalogState.status === "error") setCatalogAttempt((value) => value + 1);
            if (envState.status === "error") setSystemAttempt((value) => value + 1);
          }}
          onClose={() => setChannel(null)}
        />
      )}
    </>
  );
}
