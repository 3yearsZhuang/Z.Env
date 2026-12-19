import { SearchBinding } from "./WorkspaceSearch";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Boxes,
  Container,
  AlertCircle,
  CheckCircle2,
  Database,
  Info,
  LoaderCircle,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  Square,
  Trash2,
} from "lucide-react";
import {
  serviceList,
  serviceAction,
  cacheList,
  cacheClean,
  runtimeOverview,
  errorMessage,
  type CacheInfo,
} from "../api";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import "./ServicesCachesView.css";
import { humanBytes } from "../lib/bytes";
import { useModules } from "../lib/modules";
import { StateBlock } from "./ui/state-block";
import { Button } from "./ui/button";
import { WorkspaceHeader } from "./Navigation";
import type { OpsPane } from "../lib/nav";

const SERVICE_ACTIONS = { start: "启动", restart: "重启", stop: "停止" } as const;
type ServiceAction = keyof typeof SERVICE_ACTIONS;

// 与 caches.rs 中的官方清理命令保持一致；仅用于确认文案，执行仍由后端控制。
const CLEAN_COMMANDS: Record<string, string> = {
  brew: "brew cleanup -s",
  mise: "mise cache clear",
  npm: "npm cache clean --force",
  yarn: "yarn cache clean",
  pip: "python3 -m pip cache purge",
  uv: "uv cache clean",
  gobuild: "go clean -cache",
};

const RuntimeSection = lazy(() =>
  import("./RuntimeSection").then((m) => ({ default: m.RuntimeSection })),
);
const DockerSection = lazy(() => import("./DockerSection"));
async function dockerContainers() {
  return (await import("../api/docker")).dockerContainers();
}

function stateView(state: string): { label: string; tone: string } {
  switch (state) {
    case "started":
      return { label: "运行中", tone: "success" };
    case "error":
      return { label: "异常", tone: "error" };
    case "stopped":
      return { label: "已停止", tone: "muted" };
    case "unknown":
      return { label: "状态未知", tone: "muted" };
    case "scheduled":
      return { label: "等待启动", tone: "muted" };
    default:
      return { label: state || "状态未知", tone: "muted" };
  }
}

/** 独立维护读取状态；刷新时保留旧数据，忽略卸载或过期请求的返回。 */
function useResource<T>(fetcher: () => Promise<T>, active: boolean, refreshOnEnter = false) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(active);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const mounted = useRef(false);
  const accepted = useRef<
    { value: T; current: () => boolean; fresh: () => boolean; remaining: () => number } | undefined
  >(undefined);

  // 同一次访问的 effect 重放复用身份，真正离开后再进入才需要新的清单。
  const visitId = useMemo(
    () => (active && refreshOnEnter ? Symbol() : undefined),
    [active, refreshOnEnter],
  );
  const readingVisit = useRef<symbol | undefined>(undefined);
  useLayoutEffect(() => {
    readingVisit.current = visitId;
    return () => {
      readingVisit.current = undefined;
    };
  }, [visitId]);

  const readWithReceipt = useCallback(async () => {
    if (!mounted.current) return;
    const request = ++generation.current;
    const visit = readingVisit.current;
    const wall = Date.now();
    const mono = performance.now();
    setLoading(true);
    setError("");
    try {
      const next = await fetcher();
      if (mounted.current && request === generation.current) {
        if (refreshOnEnter && visit && readingVisit.current === visit) {
          let expired = false;
          const remaining = () => {
            const ages = [Date.now() - wall, performance.now() - mono];
            if (!expired) expired = !ages.every((age) => age >= 0 && age < 60_000);
            return expired ? 0 : 60_000 - Math.max(...ages);
          };
          const receipt = {
            value: next,
            current: () =>
              mounted.current &&
              readingVisit.current === visit &&
              request === generation.current &&
              accepted.current === receipt,
            remaining,
            fresh: () => remaining() > 0,
          };
          accepted.current = receipt;
          setData(next);
          return receipt;
        }
        setData(next);
      }
    } catch (e) {
      if (mounted.current && request === generation.current) setError(errorMessage(e));
    } finally {
      if (mounted.current && request === generation.current) setLoading(false);
    }
  }, [fetcher, refreshOnEnter]);
  const reload = useCallback(async () => {
    await readWithReceipt();
  }, [readWithReceipt]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      accepted.current = undefined;
    };
  }, []);

  // Docker 当前端点可被其他程序修改，重新进入时使用新清单。
  const entered = useRef(false);
  useEffect(() => {
    if (active && !entered.current && (generation.current === 0 || refreshOnEnter)) void reload();
    entered.current = active;
  }, [active, reload, refreshOnEnter]);

  function invalidate() {
    generation.current++;
    setData(null);
    setLoading(false);
    setError("");
    if (entered.current) void reload();
  }
  const receipt = accepted.current;
  return {
    data,
    loading,
    error,
    reload,
    invalidate,
    readWithReceipt,
    receipt: receipt?.value === data && receipt?.current() ? receipt : undefined,
  };
}

function LoadError({
  title,
  message,
  hasData,
}: {
  title: string;
  message: string;
  hasData: boolean;
}) {
  return (
    <div className="ops-feedback ops-feedback-error" role="alert">
      <AlertCircle size={17} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        <p>{message}</p>
        {hasData && <p>当前展示上次读取的结果，请重试以获取最新状态。</p>}
      </div>
    </div>
  );
}

export default function ServicesCachesView({
  section,
  selectSection,
}: {
  section: OpsPane;
  selectSection: (pane: OpsPane) => void;
}) {
  const { enabled } = useModules();
  const services = useResource(serviceList, enabled.maintenance && section === "services");
  const caches = useResource(cacheList, enabled.maintenance && section === "caches");
  const runtimes = useResource(runtimeOverview, enabled.containers && section === "containers");
  const docker = useResource(dockerContainers, enabled.containers && section === "docker", true);
  const [serviceQuery, setServiceQuery] = useState("");
  const [serviceError, setServiceError] = useState("");
  const [serviceNotice, setServiceNotice] = useState("");
  const [cacheNotice, setCacheNotice] = useState("");
  const [busy, setBusy] = useState<{ key: string; action: ServiceAction } | null>(null);
  const [cleanBusy, setCleanBusy] = useState(false);
  const [cleanTarget, setCleanTarget] = useState<CacheInfo | null>(null);
  const [cleanError, setCleanError] = useState("");
  const serviceOperation = useRef(false);
  const cacheOperation = useRef(false);
  const cleanTrigger = useRef<HTMLButtonElement | null>(null);
  const cacheRefresh = useRef<HTMLButtonElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement | null>(null);

  const serviceItems = services.data?.services ?? [];
  const query = serviceQuery.trim().toLowerCase();
  const filteredServices = serviceItems.filter((item) =>
    [
      item.name,
      item.manager === "brew" ? "Homebrew" : item.manager,
      item.pid ? `PID ${item.pid}` : "",
      stateView(item.state).label,
    ].some((field) => field.toLowerCase().includes(query)),
  );
  const runningCount = serviceItems.filter((service) => service.state === "started").length;
  const errorCount = serviceItems.filter((service) => service.state === "error").length;
  // 把最占空间的缓存排在最前，保留还未生成和只读的项目。
  const cacheItems = [...(caches.data ?? [])].sort(
    (a, b) => Number(b.exists) - Number(a.exists) || b.sizeBytes - a.sizeBytes,
  );
  const existingCaches = cacheItems.filter((cache) => cache.exists);
  const totalBytes = existingCaches.reduce((sum, cache) => sum + cache.sizeBytes, 0);
  const approx = existingCaches.some((cache) => cache.approx);
  const cleanableCount = existingCaches.filter((cache) => cache.cleanable).length;

  const engineCount = runtimes.data?.engines.filter((engine) => engine.present).length;
  const currentContext = runtimes.data?.contexts.find((context) => context.current);

  async function handleAction(manager: string, name: string, action: ServiceAction) {
    if (serviceOperation.current || services.loading) return;
    serviceOperation.current = true;
    setBusy({ key: `${manager}::${name}`, action });
    setServiceError("");
    setServiceNotice("");
    try {
      await serviceAction(manager, name, action);
      setServiceNotice(`${name} 的${SERVICE_ACTIONS[action]}命令已完成。`);
      await services.reload();
    } catch (e) {
      setServiceError(`${name} ${SERVICE_ACTIONS[action]}失败：${errorMessage(e)}`);
    } finally {
      serviceOperation.current = false;
      setBusy(null);
    }
  }

  function requestClean(cache: CacheInfo, trigger: HTMLButtonElement) {
    if (cacheOperation.current || caches.loading || !cache.exists || !cache.cleanable) return;
    cleanTrigger.current = trigger;
    setCleanTarget(cache);
    setCleanError("");
  }

  async function handleClean() {
    if (!cleanTarget || cacheOperation.current) return;
    cacheOperation.current = true;
    setCleanBusy(true);
    setCleanError("");
    setCacheNotice("");
    try {
      await cacheClean(cleanTarget.id);
      setCacheNotice(`${cleanTarget.name} 的清理命令已完成。`);
      await caches.reload();
      setCleanTarget(null);
    } catch (e) {
      setCleanError(errorMessage(e));
    } finally {
      cacheOperation.current = false;
      setCleanBusy(false);
    }
  }

  return (
    <div className="view ops-view">
      <WorkspaceHeader page={section === "caches" ? "caches" : "ops"} />
      {enabled.containers && section !== "caches" && (
        <div className="workspace-switch ops-summary" role="group" aria-label="选择资源类型">
          {enabled.maintenance && (
            <button
              aria-label="本地服务"
              aria-pressed={section === "services"}
              aria-controls="ops-services"
              aria-describedby="ops-services-summary"
              onClick={() => selectSection("services")}
            >
              <Server size={17} aria-hidden="true" />
              <span>
                本地服务
                <strong id="ops-services-summary">
                  {services.error
                    ? "读取失败"
                    : !services.data
                      ? services.loading
                        ? "读取中…"
                        : "未读取"
                      : serviceItems.length > 0
                        ? `${runningCount} / ${serviceItems.length} 运行中`
                        : "未发现服务"}
                </strong>
              </span>
            </button>
          )}
          <button
            aria-label="Docker 容器"
            aria-pressed={section === "docker"}
            aria-controls="ops-docker"
            aria-describedby="ops-docker-summary"
            onClick={() => selectSection("docker")}
          >
            <Boxes size={17} aria-hidden="true" />
            <span>
              Docker 容器
              <strong id="ops-docker-summary">
                {docker.error
                  ? "读取失败"
                  : docker.loading
                    ? "读取中…"
                    : docker.data
                      ? `${docker.data.containers.filter((c) => c.state === "running").length} / ${docker.data.containers.length} 运行中`
                      : "未读取"}
              </strong>
            </span>
          </button>
          <button
            aria-label="容器运行时"
            aria-pressed={section === "containers"}
            aria-controls="ops-containers"
            aria-describedby="ops-containers-summary"
            onClick={() => selectSection("containers")}
          >
            <Container size={17} aria-hidden="true" />
            <span>
              容器运行时
              <strong id="ops-containers-summary" title={currentContext?.name}>
                {runtimes.error
                  ? "读取失败"
                  : !runtimes.data
                    ? runtimes.loading
                      ? "读取中…"
                      : "未读取"
                    : currentContext
                      ? `当前 · ${currentContext.name}`
                      : `${engineCount} 个引擎`}
              </strong>
            </span>
          </button>
        </div>
      )}

      <section
        id="ops-services"
        hidden={section !== "services"}
        className="ops-panel"
        aria-labelledby="ops-services-title"
      >
        <div className="ops-panel-head">
          <div className="ops-section-title">
            <h2 id="ops-services-title" tabIndex={-1}>
              本地服务
            </h2>
            {errorCount > 0 && (
              <span className="ops-badge ops-badge-error">{errorCount} 项异常</span>
            )}
          </div>
          {(serviceItems.length > 1 || serviceQuery) && (
            <SearchBinding
              scope="services"
              label="搜索服务"
              placeholder="名称、状态或 PID"
              value={serviceQuery}
              change={setServiceQuery}
              standaloneClass="ops-search"
            />
          )}
          <Button
            variant="outline"
            size="sm"
            className="ops-button"
            onClick={() => {
              setServiceNotice("");
              setServiceError("");
              void services.reload();
            }}
            disabled={services.loading || busy !== null}
            aria-label={services.error ? "重试服务" : "刷新服务"}
          >
            <RefreshCw
              size={14}
              className={services.loading ? "state-spinning" : ""}
              aria-hidden="true"
            />
            {services.loading ? "读取中" : services.error ? "重试" : "刷新"}
          </Button>
        </div>

        {services.error && (
          <LoadError
            title="服务读取失败"
            message={services.error}
            hasData={services.data !== null}
          />
        )}
        {serviceError && (
          <div className="ops-feedback ops-feedback-error" role="alert">
            <AlertCircle size={17} aria-hidden="true" />
            <p>{serviceError}</p>
          </div>
        )}
        {serviceNotice && (
          <div className="ops-feedback ops-feedback-success" role="status">
            <CheckCircle2 size={17} aria-hidden="true" />
            <p>{serviceNotice}</p>
          </div>
        )}
        {(services.data?.notes ?? []).map((note) => (
          <div className="ops-note" key={note}>
            <Info size={15} aria-hidden="true" />
            <p>{note}</p>
          </div>
        ))}

        <div aria-busy={services.loading}>
          {services.loading && !services.data && (
            <StateBlock icon={LoaderCircle} spinning title="正在读取本地服务" />
          )}
          {services.data && serviceItems.length === 0 && (
            <StateBlock
              icon={Server}
              title="暂无可管理的服务"
              detail={
                !services.data.notes.length
                  ? "可管理 Homebrew 服务和 systemd 用户级服务。"
                  : undefined
              }
            />
          )}
          {serviceItems.length > 0 && filteredServices.length === 0 && (
            <StateBlock size="sm">
              没有匹配的服务。
              <Button variant="link" size="xs" onClick={() => setServiceQuery("")}>
                清空搜索
              </Button>
            </StateBlock>
          )}
          {filteredServices.length > 0 && (
            <ul className="ops-list" aria-label="本地服务列表">
              {filteredServices.map((service) => {
                const state = stateView(service.state);
                const key = `${service.manager}::${service.name}`;
                const rowBusy = busy?.key === key;
                const running = service.state === "started";
                return (
                  <li className="ops-row" key={key}>
                    <div className="ops-item-info">
                      <div className="ops-item-heading">
                        <h3>{service.name}</h3>
                        <span className={`ops-badge ops-badge-${state.tone}`}>
                          <span className="ops-status-dot" />
                          {state.label}
                        </span>
                      </div>
                      <p className="ops-item-meta">
                        {service.manager === "brew" ? "Homebrew" : service.manager}
                        {service.pid ? ` · PID ${service.pid}` : ""}
                      </p>
                    </div>
                    <div className="ops-actions">
                      {rowBusy ? (
                        <span className="ops-operation" role="status">
                          <LoaderCircle size={15} className="state-spinning" aria-hidden="true" />
                          正在{SERVICE_ACTIONS[busy.action]}…
                        </span>
                      ) : (
                        <>
                          {running ? (
                            <>
                              <Button
                                variant="secondary"
                                className="ops-button"
                                disabled={busy !== null || services.loading}
                                onClick={() =>
                                  handleAction(service.manager, service.name, "restart")
                                }
                                aria-label={`重启 ${service.name}`}
                              >
                                <RotateCw size={14} aria-hidden="true" />
                                重启
                              </Button>
                              <Button
                                variant="secondary"
                                className="ops-button"
                                disabled={busy !== null || services.loading}
                                onClick={() => handleAction(service.manager, service.name, "stop")}
                                aria-label={`停止 ${service.name}`}
                              >
                                <Square size={13} aria-hidden="true" />
                                停止
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="secondary"
                              className="ops-button ops-button-start"
                              disabled={busy !== null || services.loading}
                              onClick={() => handleAction(service.manager, service.name, "start")}
                              aria-label={`启动 ${service.name}`}
                            >
                              <Play size={14} aria-hidden="true" />
                              启动
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <section
        id="ops-caches"
        hidden={section !== "caches"}
        className="ops-panel"
        aria-labelledby="ops-caches-title"
      >
        <div className="ops-panel-head">
          <div className="ops-section-title">
            <h2 id="ops-caches-title" tabIndex={-1}>
              开发缓存
            </h2>
            {existingCaches.length > 0 && (
              <>
                <strong>
                  {approx ? "≥ " : ""}
                  {humanBytes(totalBytes)}
                </strong>
                <span>{cleanableCount} 项可清理</span>
              </>
            )}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="ops-button"
            ref={cacheRefresh}
            onClick={() => {
              setCacheNotice("");
              void caches.reload();
            }}
            disabled={caches.loading || cleanBusy}
            aria-label={caches.error ? "重试缓存" : "刷新缓存"}
          >
            <RefreshCw
              size={14}
              className={caches.loading ? "state-spinning" : ""}
              aria-hidden="true"
            />
            {caches.loading ? "统计中" : caches.error ? "重试" : "刷新"}
          </Button>
        </div>

        {caches.error && (
          <LoadError title="缓存读取失败" message={caches.error} hasData={caches.data !== null} />
        )}
        {cacheNotice && (
          <div className="ops-feedback ops-feedback-success" role="status">
            <CheckCircle2 size={17} aria-hidden="true" />
            <p>{cacheNotice}</p>
          </div>
        )}

        <div aria-busy={caches.loading}>
          {caches.loading && !caches.data && (
            <StateBlock
              icon={LoaderCircle}
              spinning
              title="正在统计开发缓存"
              detail="缓存较多时可能需要一些时间。"
            />
          )}
          {caches.data && cacheItems.length === 0 && (
            <StateBlock
              icon={Database}
              title="暂无开发缓存"
              detail="尚未探测到 Homebrew、mise、npm、pip 等工具的缓存。"
            />
          )}
          {cacheItems.length > 0 && (
            <ul className="ops-list" aria-label="开发缓存列表">
              {cacheItems.map((cache) => (
                <li className="ops-row" key={cache.id}>
                  <div className="ops-item-info">
                    <div className="ops-item-heading">
                      <h3>{cache.name}</h3>
                    </div>
                    <p className="ops-item-meta ops-path" title={cache.path}>
                      {cache.path}
                    </p>
                  </div>
                  <div className="ops-cache-actions">
                    {cache.exists && totalBytes > 0 && (
                      <div className="ops-share" aria-hidden="true">
                        <div style={{ width: `${(cache.sizeBytes / totalBytes) * 100}%` }} />
                      </div>
                    )}
                    <span
                      className="ops-size"
                      title={cache.approx ? "体积为统计下限，实际占用可能更大" : undefined}
                    >
                      {cache.exists
                        ? `${cache.approx ? "≥ " : ""}${humanBytes(cache.sizeBytes)}`
                        : "—"}
                    </span>
                    {cache.cleanable && cache.exists ? (
                      <Button
                        variant="secondary"
                        className="ops-button"
                        disabled={cleanBusy || caches.loading}
                        onClick={(event) => requestClean(cache, event.currentTarget)}
                        aria-label={`清理 ${cache.name} 缓存`}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        清理
                      </Button>
                    ) : (
                      <span
                        className="ops-readonly"
                        title={cache.exists ? "无官方清理命令" : undefined}
                      >
                        {cache.exists ? "仅查看" : "未生成"}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        {existingCaches.length > 0 && (
          <div className="ops-panel-foot">
            <Info size={15} aria-hidden="true" />
            <p>
              按已统计的占用空间排序。{approx && "「≥」表示统计下限。"}清理前可核对实际执行的命令。
            </p>
          </div>
        )}
      </section>

      {enabled.containers && section === "docker" && (
        <div id="ops-docker">
          <Suspense fallback={<p role="status">正在打开 Docker 容器…</p>}>
            <DockerSection
              active={section === "docker"}
              data={docker.data}
              loading={docker.loading}
              error={docker.error}
              reload={docker.reload}
              comparisonReceipt={docker.receipt}
              readComparison={docker.readWithReceipt}
              openRuntime={() => selectSection("containers")}
            />
          </Suspense>
        </div>
      )}
      {enabled.containers && (section === "containers" || runtimes.data || runtimes.loading) && (
        <div hidden={section !== "containers"} id="ops-containers">
          <Suspense fallback={<p role="status">正在打开容器运行时…</p>}>
            <RuntimeSection
              data={runtimes.data}
              loading={runtimes.loading}
              error={runtimes.error}
              onRetry={() => void runtimes.reload()}
              // 切换成功后必须重读：context 变了，"当前"标记与可切换项都要跟着变。
              onSwitched={() => {
                docker.invalidate();
                void runtimes.reload();
              }}
            />
          </Suspense>
        </div>
      )}
      <Dialog
        open={cleanTarget !== null}
        onOpenChange={(open) => {
          if (!open && !cacheOperation.current) setCleanTarget(null);
        }}
      >
        <DialogContent
          className="ops-clean-dialog"
          showClose={!cleanBusy}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancelButton.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (cleanTrigger.current?.isConnected && !cleanTrigger.current.disabled) {
              cleanTrigger.current.focus();
            } else {
              cacheRefresh.current?.focus();
            }
          }}
        >
          <div className="dialog-head">
            <DialogTitle>清理 {cleanTarget?.name} 缓存</DialogTitle>
            <DialogDescription>清理后，工具可能需要重新下载或生成缓存。</DialogDescription>
          </div>
          {cleanTarget && (
            <div className="dialog-body">
              <div className="ops-clean-summary">
                <span>当前缓存占用</span>
                <strong>
                  {cleanTarget.approx ? "≥ " : ""}
                  {humanBytes(cleanTarget.sizeBytes)}
                </strong>
              </div>
              <p className="ops-path ops-clean-path">{cleanTarget.path}</p>
              <span className="ops-command-label">将执行的官方命令</span>
              <code className="ops-command">
                {CLEAN_COMMANDS[cleanTarget.id] ?? "由工具提供的官方清理命令"}
              </code>
              {cleanTarget.id === "pip" && (
                <p className="ops-dialog-hint">Windows 使用 python -m pip cache purge。</p>
              )}
              <p className="ops-dialog-hint">大缓存可能需要几分钟，清理期间请保持应用开启。</p>
              {cleanError && (
                <div className="ops-feedback ops-feedback-error" role="alert">
                  <AlertCircle size={17} aria-hidden="true" />
                  <div>
                    <strong>清理失败</strong>
                    <p>{cleanError}</p>
                  </div>
                </div>
              )}
              {cleanBusy && (
                <p className="ops-operation" role="status">
                  <LoaderCircle size={16} className="state-spinning" aria-hidden="true" />
                  正在清理 {cleanTarget.name} 缓存…
                </p>
              )}
            </div>
          )}
          <div className="dialog-foot">
            <Button
              variant="secondary"
              ref={cancelButton}
              disabled={cleanBusy}
              onClick={() => setCleanTarget(null)}
            >
              取消
            </Button>
            <Button variant="default" disabled={cleanBusy} onClick={handleClean}>
              {cleanBusy ? (
                <LoaderCircle size={14} className="state-spinning" aria-hidden="true" />
              ) : (
                <Trash2 size={14} aria-hidden="true" />
              )}
              {cleanBusy ? "清理中…" : cleanError ? "重试清理" : "确认清理"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
