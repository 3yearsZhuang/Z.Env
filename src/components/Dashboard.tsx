import DashboardLayout from "./DashboardLayout";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Battery,
  BatteryCharging,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cpu,
  GitBranch,
  HardDrive,
  MemoryStick,
  Monitor,
  Network,
  Package,
  Pause,
  Play,
  RefreshCw,
  ServerOff,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import OverviewDial from "./OverviewDial";
import OverviewLinks, { type ProjectActions } from "./OverviewLinks";
import { ids, useModules } from "../lib/modules";
import type { Navigate } from "../lib/nav";
import { readEnvInfo } from "../lib/envInfo";
import {
  appendSample,
  diskUsage,
  rate,
  sample,
  type Metric,
  type Sample,
} from "../lib/resourceHistory";
import {
  systemStats,
  type SystemStats,
  checkMise,
  type MiseStatus,
  type EnvInfo,
  errorMessage,
} from "../api";
import { Button } from "./ui/button";
import { Panel } from "./ui/panel";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Notice } from "./ui/notice";
import { StateBlock } from "./ui/state-block";
import ResourceChart from "./ResourceChart";
import "./Dashboard.css";

function metricRows(stats: SystemStats, last: Sample) {
  const disk = diskUsage(stats);
  const [down, unit] = last.rx === null ? ["—", ""] : rate(last.rx);
  return [
    {
      id: "cpu",
      icon: Cpu,
      label: "CPU",
      value: stats.cpuUsage.toFixed(1),
      unit: "%",
      meta: `${stats.cpuCores} 核心`,
    },
    {
      id: "memory",
      icon: MemoryStick,
      label: "内存",
      value: stats.memoryUsedGb.toFixed(1),
      unit: "GB",
      meta: `共 ${stats.memoryTotalGb.toFixed(0)} GB`,
    },
    {
      id: "disk",
      icon: HardDrive,
      label: "磁盘",
      value: disk.total > 0 ? disk.used.toFixed(0) : "—",
      unit: disk.total > 0 ? "GB" : "",
      meta: disk.total > 0 ? `共 ${disk.total.toFixed(0)} GB` : "未读取到容量",
    },
    {
      id: "rx",
      icon: Network,
      label: "网络下行",
      value: down,
      unit,
      meta: last.tx === null ? "未检测到网卡" : `上行 ${rate(last.tx).join(" ")}`,
    },
  ] as const;
}

function DeviceDetails({ stats, env }: { stats: SystemStats; env: EnvInfo | null }) {
  const components = (items: SystemStats["memories"]) =>
    items.map((item) => [item.title, item.size].filter(Boolean).join(" · ")).join(" / ");
  const battery = stats.battery;
  const os = env ? [env.os.name, env.os.version].filter(Boolean).join(" ") : stats.osName;
  return (
    <Dialog>
      <DialogTrigger className="overview-link">
        硬件详情
        <ChevronRight size={14} />
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="hardware-dialog">
        <div className="dialog-head">
          <DialogTitle>硬件详情</DialogTitle>
        </div>
        <div className="dialog-body">
          <dl className="device-list">
            <Info label="设备名称">{stats.hostName}</Info>
            <Info label="操作系统">{os}</Info>
            {battery && (
              <Info label="电池">
                {battery.charging ? <BatteryCharging size={16} /> : <Battery size={16} />}
                {Math.round(battery.percent)}% · {battery.charging ? "充电中" : "使用中"}
              </Info>
            )}
            <Info label="处理器">
              {stats.cpuBrand} · {stats.cpuCores} 核心
            </Info>
            <Info label="系统架构">{env?.os.arch}</Info>
            <Info label="图形处理器">
              {stats.gpus.map((g) => [g.name, g.vram].filter(Boolean).join(" · ")).join(" / ") ||
                "未检测到"}
            </Info>
            <Info label="内存">
              {components(stats.memories) || `${stats.memoryTotalGb.toFixed(1)} GB`}
            </Info>
            <Info label="存储">
              {components(stats.storage) || stats.disks.map((d) => d.model || d.name).join(" / ")}
            </Info>
            {stats.disks.map((d, i) => (
              <Info key={i} label={d.name}>
                {d.availableGb.toFixed(1)} GB 可用，共 {d.totalGb.toFixed(1)} GB
              </Info>
            ))}
            <Info label="网络接口">
              {stats.interfaces.map((i) => i.name).join("、") || "未检测到网卡"}
            </Info>
          </dl>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Info({
  label,
  children,
  icon: Icon,
}: {
  label: string;
  children: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div>
      <dt>
        {Icon && <Icon size={15} />}
        {label}
      </dt>
      <dd>{children || "—"}</dd>
    </div>
  );
}

// 部分工具返回版本号以外的构建日期、渠道和编译平台。保留完整输出供查看。
function Version({ text }: { text: string }) {
  return <span title={text}>{text.match(/\d+\.\d+(?:\.\d+)*(?:[-+][\w.]+)?/)?.[0] ?? text}</span>;
}

interface Props {
  projects?: ProjectActions;
  onNavigate: Navigate;
  active?: boolean;
  initialHistory?: Sample[];
}

export default function Dashboard({ onNavigate, projects, active = true, initialHistory }: Props) {
  const { enabled } = useModules();
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [mise, setMise] = useState<MiseStatus | null>(null);
  const [env, setEnv] = useState<EnvInfo | null>(null);
  const [history, setHistory] = useState(initialHistory ?? []);
  const [trendOpen, setTrendOpen] = useState(false);
  const [metric, setMetric] = useState<Metric>("cpu");
  const [paused, setPaused] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [envError, setEnvError] = useState("");
  const [checking, setChecking] = useState(false);
  const [idleCadence, setIdleCadence] = useState(false);
  const inFlight = useRef(false);
  const envInFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const s = await systemStats();
      const current = sample(s);
      setStats(s);
      setHistory((prev) => appendSample(prev, current));
      setError(null);
    } catch (e) {
      setError(errorMessage(e) || "未收到系统数据");
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  const detect = useCallback(async (force = false) => {
    if (envInFlight.current) return;
    envInFlight.current = true;
    setChecking(true);
    const [manager, info] = await Promise.allSettled([checkMise(), readEnvInfo({ force })]);
    if (manager.status === "fulfilled") setMise(manager.value);
    if (info.status === "fulfilled") setEnv(info.value);
    const failures = [manager, info].flatMap((result) =>
      result.status === "rejected" ? [errorMessage(result.reason) || "未收到环境数据"] : [],
    );
    setEnvError([...new Set(failures)].join(" · "));
    envInFlight.current = false;
    setChecking(false);
  }, []);

  useEffect(() => {
    if (active && enabled.development) void detect();
  }, [active, enabled.development, detect]);
  // 离开概览或隐藏窗口即停采。保留近五分钟的历史，切回概览时补一次。
  useEffect(() => {
    if (!active || paused || !enabled.maintenance) return;
    let timer: number | undefined;
    let disposed = false;
    const schedule = () => {
      if (disposed) return;
      window.clearTimeout(timer);
      if (document.hidden) return;
      const focused = document.hasFocus();
      setIdleCadence(!focused);
      timer = window.setTimeout(
        () => {
          void refresh().finally(schedule);
        },
        focused ? 2000 : 10000,
      );
    };
    const resume = () => {
      if (!document.hidden) void refresh();
      schedule();
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("blur", schedule);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("blur", schedule);
    };
  }, [active, paused, refresh, enabled.maintenance]);

  const last = history[history.length - 1];
  const packages = env?.pkg.filter((p) => p.available);
  const miseVersion = mise?.installed ? mise.version : null;
  const recheck = () => {
    if (enabled.maintenance) void refresh();
    if (enabled.development) void detect(true);
  };
  function showTrend(next: Metric) {
    setMetric(next);
    setTrendOpen(true);
  }
  const os =
    enabled.development && env
      ? [env.os.name, env.os.version].filter(Boolean).join(" ")
      : stats?.osName;
  const renderWorkbench = (compact = false) => (
    <OverviewLinks
      key={projects?.recent[0] ?? ""}
      projects={projects}
      onNavigate={onNavigate}
      compact={compact}
    >
      <dl className="device-list">
        <Info label="mise" icon={SquareTerminal}>
          {mise?.installed ? (
            <>
              <span className="install-dot" aria-label="已安装" />
              {mise.version ? <Version text={mise.version} /> : "已安装"}
            </>
          ) : mise ? (
            <a href="https://mise.jdx.dev/getting-started.html" target="_blank" rel="noreferrer">
              查看安装指南
              <ArrowUpRight size={14} />
            </a>
          ) : checking ? (
            "检测中…"
          ) : (
            "检测失败"
          )}
        </Info>
        <Info label="Git" icon={GitBranch}>
          {env?.git_version ? <Version text={env.git_version} /> : env ? "未检测到" : "—"}
        </Info>
        {packages?.length ? (
          packages.map((pkg) => (
            <Info label={pkg.name === "brew" ? "Homebrew" : pkg.name} icon={Package} key={pkg.name}>
              {pkg.version ? <Version text={pkg.version} /> : "可用"}
            </Info>
          ))
        ) : (
          <Info label="包管理器" icon={Package}>
            {env ? "未检测到" : "—"}
          </Info>
        )}
      </dl>
      <div className="env-actions">
        <button className="overview-link" onClick={() => void detect(true)} disabled={checking}>
          <RefreshCw size={14} />
          刷新环境
        </button>
        <button className="overview-link" onClick={() => onNavigate("runtime")}>
          运行时版本
          <ArrowRight size={14} />
        </button>
      </div>
    </OverviewLinks>
  );
  const workbench = renderWorkbench();
  const device = stats && (
    <div className="resource-info">
      <div className="resource-controls">
        <span
          className={`live-status ${error ? "failed" : paused ? "paused" : ""}`}
          title={
            paused && last
              ? `上次采样 ${new Date(last.time).toLocaleTimeString()}`
              : idleCadence
                ? "窗口失焦，每 10 秒采样"
                : "每 2 秒采样"
          }
        >
          {error ? "更新失败" : paused ? "已暂停" : idleCadence ? "低频采样" : "自动更新"}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={paused ? "继续采样" : "暂停采样"}
          title={paused ? "继续采样" : "暂停采样"}
          onClick={() => setPaused((p) => !p)}
        >
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={recheck}
          disabled={refreshing || checking}
          title="刷新系统和环境信息"
          aria-label="刷新系统和环境信息"
        >
          <RefreshCw size={15} className={checking ? "workspace-spinner" : ""} />
        </Button>
      </div>
      <h2 title={stats.hostName ?? undefined}>{stats.hostName || "系统资源"}</h2>
      <div className="device-summary">
        <span>
          <Monitor size={15} />
          {os || "本机"}
        </span>
        <span title={stats.cpuBrand ?? undefined}>
          <Cpu size={15} />
          {stats.cpuBrand || stats.cpuCores + " 核心"}
        </span>
      </div>
      <div className="resource-actions">
        <button
          className="overview-link trend-toggle"
          aria-expanded={trendOpen}
          onClick={() => setTrendOpen((v) => !v)}
        >
          {trendOpen ? (
            <>
              <ChevronUp size={16} />
              收起趋势
            </>
          ) : (
            <>
              <ChevronDown size={16} />
              查看趋势
            </>
          )}
        </button>
        <DeviceDetails stats={stats} env={enabled.development ? env : null} />
      </div>
    </div>
  );
  const metricCards = stats
    ? metricRows(stats, last).map(({ id, label, icon: Icon, value, unit, meta }) => (
        <button
          key={id}
          aria-pressed={trendOpen && id === metric}
          aria-label={label}
          aria-description={`${value} ${unit}，${meta}`}
          title={meta}
          onClick={() => showTrend(id)}
        >
          <span className="resource-title">
            <Icon size={16} />
            {label}
          </span>
          <span className="resource-value">
            {value}
            {unit && <small>{unit}</small>}
          </span>
          <span className="resource-meta">{meta}</span>
        </button>
      ))
    : [];
  return (
    <div className="dashboard-view">
      <div className="dashboard-panels">
        {enabled.maintenance && error && stats && (
          <Notice tone="error">更新失败，当前显示上次采样数据。{error}</Notice>
        )}
        {enabled.maintenance ? (
          stats ? (
            <>
              <DashboardLayout
                active={active}
                cards={{
                  device: (
                    <Panel className="restored-dashboard-card">
                      <h2>设备</h2>
                      {device}
                    </Panel>
                  ),
                  cores: (
                    <Panel className="restored-dashboard-card">
                      <h2>逻辑 CPU</h2>
                      <p>{stats.cpuCores} 核心</p>
                    </Panel>
                  ),
                  memoryDial: (
                    <Panel className="restored-dashboard-card">
                      <h2>内存仪表</h2>
                      <OverviewDial
                        percent={stats.memoryPercent}
                        onOpen={() => showTrend("memory")}
                      />
                    </Panel>
                  ),
                  cpu: metricCards[0],
                  memory: metricCards[1],
                  disk: metricCards[2],
                  network: metricCards[3],
                  workbench,
                }}
                grouped={(controls, editing) => (
                  <Panel spacing="none" className="dashboard-shell">
                    <header className="dashboard-shell-head">
                      <span className="dashboard-shell-title">环境与资源</span>
                      <div className="dashboard-shell-controls">{controls}</div>
                    </header>
                    <div className="restored-grouped-grid">
                      <Panel className="restored-dashboard-card restored-device" aria-label="设备">
                        <header className="restored-group-heading">
                          <h2>设备</h2>
                        </header>
                        <div className="restored-device-body" inert={editing}>
                          {device}
                        </div>
                      </Panel>
                      <Panel
                        className="restored-dashboard-card restored-resources"
                        aria-label="资源监测"
                      >
                        <header className="restored-group-heading">
                          <h2>资源</h2>
                        </header>
                        <div
                          inert={editing}
                          className="resource-tabs"
                          role="group"
                          aria-label="选择监测指标"
                        >
                          {metricCards}
                        </div>
                      </Panel>
                      <div className="restored-workbench" inert={editing}>
                        {renderWorkbench(true)}
                      </div>
                    </div>
                  </Panel>
                )}
              />
              {trendOpen && <ResourceChart history={history} metric={metric} />}
            </>
          ) : error ? (
            <Panel spacing="none">
              <StateBlock
                icon={ServerOff}
                title="暂时无法读取系统资源"
                detail="请检查 Z.Env 桌面应用的连接，再重新检测。"
                action={
                  <Button variant="outline" onClick={recheck} disabled={refreshing}>
                    重新检测
                  </Button>
                }
              />
              <details className="resource-error-detail">
                <summary>查看错误详情</summary>
                {error}
              </details>
            </Panel>
          ) : (
            <div className="resource-skeleton" role="status" aria-label="正在检测系统资源" />
          )
        ) : (
          <Panel spacing="none" className="module-summary">
            <div>
              <span>已启用 {ids.filter((id) => enabled[id]).length} 个模块</span>
              <h2>
                {enabled.development
                  ? "开发环境"
                  : enabled.ai
                    ? "AI 工作区"
                    : enabled.containers
                      ? "容器管理"
                      : "项目配置"}
              </h2>
              {enabled.development && (miseVersion || env?.git_version) && (
                <p>
                  {miseVersion && (
                    <>
                      mise <Version text={miseVersion} />
                    </>
                  )}
                  {miseVersion && env?.git_version && " · "}
                  {env?.git_version && (
                    <>
                      Git <Version text={env.git_version} />
                    </>
                  )}
                </p>
              )}
              <button className="overview-link trend-toggle" onClick={() => onNavigate("settings")}>
                功能模块
                <ChevronRight size={15} />
              </button>
            </div>
            <img src="/zenv-icon.png" alt="" width="128" height="128" />
          </Panel>
        )}
        {enabled.development && envError && (
          <Notice tone="warn">
            {mise || env ? "部分信息未能更新，可能已过期。" : "暂时无法读取开发环境。"}
            {envError}{" "}
            <button className="link-btn" disabled={checking} onClick={() => void detect(true)}>
              重试
            </button>
          </Notice>
        )}
        {(!enabled.maintenance || !stats) && workbench}
      </div>
    </div>
  );
}
