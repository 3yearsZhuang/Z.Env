import { SearchBinding } from "./WorkspaceSearch";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Boxes,
  ChevronRight,
  FileText,
  LoaderCircle,
  Play,
  RefreshCw,
  RotateCw,
  Square,
} from "lucide-react";
import { errorMessage } from "../api";
import {
  dockerExecute,
  dockerPlan,
  type Container,
  type ContainerAction,
  type DockerInventory,
} from "../api/docker";
import { confirmWrite } from "../lib/confirm";
import { Button } from "./ui/button";
import { StateBlock } from "./ui/state-block";
import DockerDetails from "./DockerDetails";
import "./DockerSection.css";

type AcceptedList = Readonly<{
  value: DockerInventory;
  current: () => boolean;
  fresh: () => boolean;
  remaining: () => number;
}>;

interface Props {
  active: boolean;
  data: DockerInventory | null;
  loading: boolean;
  error: string;
  reload: () => Promise<void>;
  openRuntime: () => void;
  comparisonReceipt?: AcceptedList;
  readComparison?: () => Promise<AcceptedList | undefined>;
}
const labels = { start: "启动", stop: "停止", restart: "重启" };
const states: Record<string, string> = {
  created: "已创建",
  running: "运行中",
  paused: "已暂停",
  restarting: "重启中",
  exited: "已停止",
  removing: "移除中",
  dead: "异常",
};
function statusOf(row: Container) {
  const running = row.state === "running";
  const unhealthy = running && row.status.includes("(unhealthy)");
  const failed = row.state === "exited" && /^Exited \([1-9]\d*\)/.test(row.status);
  const warning = unhealthy || failed || row.state === "dead" || row.state === "restarting";
  const label = unhealthy
    ? "健康检查失败"
    : failed
      ? "异常退出"
      : running && row.status.includes("(health: starting)")
        ? "启动中"
        : (states[row.state] ?? row.state);
  return { label, warning, tone: warning ? "error" : running ? "success" : "muted" };
}
function portSummary(ports: string) {
  const matches = ports
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.includes("->"))
    .map((s) => {
      const [host, inner] = s.split("->");
      return host.slice(host.lastIndexOf(":") + 1) + " → " + inner.replace(/\/tcp$/, "");
    });
  const unique = [...new Set(matches)];
  return unique.length ? unique[0] + (unique.length > 1 ? "  +" + (unique.length - 1) : "") : "";
}

function groupsFor(rows: Container[], project: string, filter: string, query: string) {
  const groups = new Map<string, Container[]>();
  const needle = query.trim().toLowerCase();
  for (const row of rows) {
    const status = statusOf(row);
    if (project && (row.project || "@none") !== project) continue;
    if (filter === "running" && row.state !== "running") continue;
    if (filter === "stopped" && !["created", "exited", "dead"].includes(row.state)) continue;
    if (filter === "warning" && !status.warning) continue;
    if (
      needle &&
      ![
        row.name,
        row.project,
        row.service,
        row.id,
        row.image,
        row.ports,
        status.label,
        row.state,
      ].some((field) => field.toLowerCase().includes(needle))
    )
      continue;
    const list = groups.get(row.project) ?? [];
    list.push(row);
    groups.set(row.project, list);
  }
  return [...groups].sort(([a], [b]) => (a && b ? a.localeCompare(b) : a ? -1 : 1));
}

export default function DockerSection({
  active,
  data,
  loading,
  error,
  reload,
  openRuntime,
  comparisonReceipt,
  readComparison,
}: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [project, setProject] = useState("");
  const [detail, setDetail] = useState<{ row: Container; logs: boolean } | null>(null);
  const [busy, setBusy] = useState<{ id: string; action: ContainerAction } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const inFlight = useRef(false);
  const epoch = useRef(0);
  const previousEngine = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!active) {
      setDetail(null);
      setNotice(null);
    }
    return () => {
      epoch.current++;
    };
  }, [active, data, loading]);
  useEffect(() => {
    if (!data) return;
    if (previousEngine.current && previousEngine.current !== data.engineKey) {
      setQuery("");
      setFilter("");
      setProject("");
      setNotice(null);
      setDetail(null);
    }
    previousEngine.current = data.engineKey;
  }, [data]);
  const [pinned, setPinned] = useState<AcceptedList>();
  const [expired, setExpired] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [comparison, setComparison] = useState<{
    receipt: AcceptedList;
    counts: [number, number, number];
    affected: ReadonlySet<string>;
  }>();
  const [inspection, setInspection] = useState<AcceptedList>();
  const inspectionRef = useRef<AcceptedList | undefined>(undefined);
  const pin = useRef<AcceptedList | undefined>(undefined);
  const attempt = useRef<symbol | undefined>(undefined);
  const liveView = useRef<symbol | undefined>(undefined);
  const liveRender = useRef<symbol | undefined>(undefined);
  const renderEpoch = Symbol();
  function clearComparison() {
    inspectionRef.current = undefined;
    setInspection(undefined);
    pin.current = undefined;
    attempt.current = undefined;
    setPinned(undefined);
    setComparing(false);
    setComparison(undefined);
  }
  useLayoutEffect(() => {
    setExpired(false);
    if (!comparisonReceipt) return;
    let timer: number;
    const check = () => {
      const remaining = comparisonReceipt.remaining();
      if (remaining > 0) {
        timer = window.setTimeout(check, Math.ceil(remaining));
      } else {
        clearComparison();
        setExpired(true);
      }
    };
    check();
    return () => window.clearTimeout(timer);
  }, [comparisonReceipt]);
  useLayoutEffect(() => {
    if (!active) return;
    const owner = Symbol();
    liveView.current = owner;
    const hide = () => {
      if (document.hidden) clearComparison();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      liveView.current = undefined;
      pin.current = undefined;
      attempt.current = undefined;
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active]);
  useLayoutEffect(() => {
    liveRender.current = renderEpoch;
    return () => {
      liveRender.current = undefined;
    };
  });

  function canStartComparison(receipt: AcceptedList | undefined) {
    return (
      !!liveView.current &&
      liveRender.current === renderEpoch &&
      !document.hidden &&
      !loading &&
      !error &&
      !inFlight.current &&
      !attempt.current &&
      !!receipt &&
      receipt.value === data &&
      receipt.value.overrideSource === null &&
      receipt.current() &&
      receipt.fresh()
    );
  }
  function pinComparison() {
    if (!comparisonReceipt || !canStartComparison(comparisonReceipt) || pin.current) return;
    pin.current = comparisonReceipt;
    setPinned(comparisonReceipt);
    setComparison(undefined);
  }
  async function compare() {
    const baseline = pinned;
    if (!baseline || pin.current !== baseline || !canStartComparison(baseline) || !readComparison)
      return;
    const owner = liveView.current;
    const ticket = Symbol();
    pin.current = undefined;
    attempt.current = ticket;
    setPinned(undefined);
    setComparing(true);
    setComparison(undefined);
    try {
      const next = await readComparison();
      if (
        !next ||
        liveView.current !== owner ||
        attempt.current !== ticket ||
        document.hidden ||
        !next.current() ||
        !next.fresh() ||
        !baseline.fresh() ||
        next.value.overrideSource !== null ||
        next.value.engineKey !== baseline.value.engineKey ||
        next.value.context !== baseline.value.context
      )
        return;
      const before = new Map(baseline.value.containers.map((row) => [row.id, row.state]));
      const after = new Map(next.value.containers.map((row) => [row.id, row.state]));
      let newer = 0,
        absent = 0,
        changed = 0;
      const affected = new Set<string>();
      for (const [id, state] of after) {
        if (!before.has(id)) {
          newer++;
          affected.add(id);
        } else if (before.get(id) !== state) {
          changed++;
          affected.add(id);
        }
      }
      for (const id of before.keys()) if (!after.has(id)) absent++;
      setComparison({ receipt: next, counts: [newer, absent, changed], affected });
    } finally {
      if (attempt.current === ticket) {
        attempt.current = undefined;
        setComparing(false);
      }
    }
  }
  const rows = data?.containers ?? [];
  const projects = Array.from(new Set(rows.map((r) => r.project).filter(Boolean))).sort();
  const scoped =
    projects.includes(project) || (project === "@none" && rows.some((r) => !r.project))
      ? project
      : "";
  const inspecting =
    !!comparison &&
    inspection === comparison.receipt &&
    inspection.value === data &&
    inspection.current() &&
    inspection.fresh();
  useLayoutEffect(() => {
    if (inspection && !inspecting) {
      inspectionRef.current = undefined;
      setInspection(undefined);
    }
  }, [inspection, inspecting]);
  const groups = inspecting
    ? groupsFor(
        rows.filter((row) => comparison.affected.has(row.id)),
        "",
        "",
        "",
      )
    : groupsFor(rows, scoped, filter, query);
  const unavailable = !active || loading || !!error || !!busy;
  const readOnly = !data?.canManage;
  async function change(row: Container, action: ContainerAction) {
    if (
      !data ||
      liveRender.current !== renderEpoch ||
      unavailable ||
      readOnly ||
      inFlight.current ||
      attempt.current ||
      inspectionRef.current
    )
      return;
    clearComparison();
    const turn = epoch.current;
    inFlight.current = true;
    setBusy({ id: row.id, action });
    setNotice(null);
    let refresh = false;
    try {
      const plan = await dockerPlan(data, row, action);
      if (turn !== epoch.current) return;
      const impact =
        action === "start"
          ? "容器将使用原有的挂载和端口配置启动。"
          : "现有连接会中断，未保存的进程状态可能丢失。";
      const ok = await confirmWrite(
        [
          plan.context + "  ·  " + row.name + "  ·  " + row.id.slice(0, 12),
          row.image,
          impact,
          "仅向该容器发送操作，依赖它的服务可能受到影响。",
        ].join("\n"),
        { title: labels[action] + " Docker 容器", okLabel: labels[action] },
      );
      if (turn !== epoch.current) return;
      if (!ok) {
        setNotice({ text: "已取消，未提交容器操作。" });
        return;
      }
      refresh = true;
      await dockerExecute(plan);
      if (turn === epoch.current)
        setNotice({ text: row.name + " 已" + labels[action] + "，状态核对通过。" });
    } catch (reason) {
      if (turn === epoch.current) {
        setNotice({
          error: true,
          text: row.name + " " + labels[action] + "未确认。" + errorMessage(reason),
        });
        refresh = true;
      }
    } finally {
      try {
        if (refresh) await reload();
      } finally {
        inFlight.current = false;
        setBusy(null);
      }
    }
  }

  return (
    <section className="ops-panel docker-list" aria-label="Docker 容器管理">
      <div className="ops-panel-head">
        <div className="ops-section-title">
          <h2>Docker 容器</h2>
          <Button
            size="xs"
            variant="link"
            onClick={openRuntime}
            disabled={!!busy}
            title="查看引擎并切换 Docker 上下文"
          >
            {data?.context || "查看运行时"}
            <ArrowUpRight size={13} aria-hidden="true" />
          </Button>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={loading || !!busy}
          aria-label="刷新 Docker 容器"
          onClick={() => {
            if (attempt.current) return;
            clearComparison();
            setNotice(null);
            void reload();
          }}
        >
          <RefreshCw size={14} className={loading ? "state-spinning" : ""} aria-hidden="true" />
          {loading ? "读取中" : error ? "重试" : "刷新"}
        </Button>
        {readComparison &&
          data?.overrideSource === null &&
          !error &&
          !expired &&
          (comparisonReceipt || comparing) &&
          (pinned ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={loading || !!busy}
                onClick={() => void compare()}
              >
                刷新并比较清单
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (pin.current === pinned && liveRender.current === renderEpoch)
                    clearComparison();
                }}
              >
                清除暂存
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={loading || !!busy || comparing}
              onClick={pinComparison}
            >
              {comparing ? "比较中…" : "暂存当前清单"}
            </Button>
          ))}
        {!inspecting && (
          <SearchBinding
            scope="docker"
            label="搜索容器"
            placeholder="名称、镜像、端口或 ID"
            value={query}
            change={(next) => {
              if (!inspectionRef.current && liveRender.current === renderEpoch) setQuery(next);
            }}
            standaloneClass="ops-search"
            standaloneVisible={rows.length > 0}
          />
        )}
        {!inspecting && rows.length > 0 && (
          <div className="docker-toolbar">
            {projects.length > 0 && (
              <select
                value={scoped}
                onChange={(e) => {
                  if (!inspectionRef.current && liveRender.current === renderEpoch)
                    setProject(e.target.value);
                }}
                aria-label="Compose 项目"
              >
                <option value="">全部项目</option>
                {projects.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                {rows.some((r) => !r.project) && <option value="@none">独立容器</option>}
              </select>
            )}
            <select
              value={filter}
              onChange={(e) => {
                if (!inspectionRef.current && liveRender.current === renderEpoch)
                  setFilter(e.target.value);
              }}
              aria-label="容器状态"
            >
              <option value="">全部状态</option>
              <option value="running">运行中</option>
              <option value="stopped">已停止</option>
              <option value="warning">需关注</option>
            </select>
          </div>
        )}
      </div>
      {error && (
        <div role="alert" className="ops-feedback ops-feedback-error">
          {error}
          {data ? " 上次清单已失效，请刷新。" : ""}
        </div>
      )}
      {expired && !loading && !error && data?.overrideSource === null && (
        <p role="status" className="ops-note">
          清单已过期，请刷新后再比较或复制回环地址。
        </p>
      )}
      {comparison?.receipt.value === data && comparison?.receipt.current() && (
        <div>
          <p className="ops-note" role="status">
            两次清单：仅本次可见 {comparison.counts[0]}，本次未见 {comparison.counts[1]}，状态不同{" "}
            {comparison.counts[2]}。 不代表创建、删除或健康。
          </p>
          {comparison.affected.size > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={inspecting}
              disabled={unavailable}
              onClick={() => {
                if (
                  liveRender.current !== renderEpoch ||
                  !liveView.current ||
                  !comparison.receipt.current() ||
                  unavailable ||
                  inFlight.current ||
                  attempt.current ||
                  document.hidden
                )
                  return;
                if (inspecting) {
                  inspectionRef.current = undefined;
                  setInspection(undefined);
                } else if (comparison.receipt.fresh()) {
                  inspectionRef.current = comparison.receipt;
                  setInspection(comparison.receipt);
                }
              }}
            >
              {inspecting ? "返回标准清单" : "只查看本次变化的容器"}
            </Button>
          )}
        </div>
      )}
      {notice && (
        <div
          className={"ops-feedback ops-feedback-" + (notice.error ? "error" : "success")}
          role={notice.error ? "alert" : "status"}
        >
          {notice.text}
        </div>
      )}
      {data?.overrideSource && (
        <p className="ops-note">
          当前连接由 {data.overrideSource} 指定。切换默认上下文后，请重新核对实际连接。
        </p>
      )}
      {loading && !data && <StateBlock icon={LoaderCircle} spinning title="正在读取 Docker 容器" />}
      {data && !error && !loading && rows.length === 0 && (
        <StateBlock
          icon={Boxes}
          title="当前引擎没有容器"
          detail="可在容器运行时中查看其他上下文。"
        />
      )}
      {rows.length > 0 && !groups.length && (
        <StateBlock
          title="没有匹配的容器"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFilter("");
                setProject("");
                setQuery("");
              }}
            >
              清除筛选
            </Button>
          }
        />
      )}
      {groups.map(([name, items]) => (
        <section key={name} className="docker-group" aria-label={name || "独立容器"}>
          <h3>
            <Boxes size={14} aria-hidden="true" />
            {name || "独立容器"}
            <span>{items.length}</span>
          </h3>
          <ul aria-busy={loading}>
            {items.map((row) => {
              const status = statusOf(row);
              const port = portSummary(row.ports);
              const running = row.state === "running";
              const startable = ["created", "exited"].includes(row.state);
              return (
                <li key={row.id} className="docker-row">
                  <div className="ops-item-info">
                    <div className="ops-item-heading">
                      <button
                        className="docker-name"
                        disabled={unavailable}
                        onClick={() => setDetail({ row, logs: false })}
                        aria-label={"查看 " + row.name + " 详情"}
                      >
                        <span>{row.name}</span>
                        <ChevronRight size={13} aria-hidden="true" />
                      </button>
                      <span title={row.status} className={"ops-badge ops-badge-" + status.tone}>
                        <span className="ops-status-dot" />
                        {status.label}
                      </span>
                    </div>
                    <p className="ops-item-meta">{row.image}</p>
                  </div>
                  {port && (
                    <code className="docker-port" title={row.ports}>
                      {port}
                    </code>
                  )}
                  <div className="ops-actions">
                    {busy?.id === row.id ? (
                      <span role="status" className="ops-operation">
                        <LoaderCircle size={15} className="state-spinning" aria-hidden="true" />
                        正在{labels[busy.action]}…
                      </span>
                    ) : (
                      <>
                        <Button
                          size="xs"
                          variant="ghost"
                          aria-label={"查看 " + row.name + " 日志"}
                          disabled={unavailable}
                          onClick={() => setDetail({ row, logs: true })}
                        >
                          <FileText size={14} aria-hidden="true" />
                          日志
                        </Button>
                        {running && !inspecting && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            title="重启"
                            aria-label={"重启 " + row.name}
                            disabled={unavailable || readOnly}
                            onClick={() => void change(row, "restart")}
                          >
                            <RotateCw size={14} aria-hidden="true" />
                          </Button>
                        )}
                        {!inspecting && (running || startable) && (
                          <Button
                            size="xs"
                            variant={running ? "outline" : "secondary"}
                            className={running ? "" : "ops-button-start"}
                            disabled={unavailable || readOnly}
                            aria-label={(running ? "停止 " : "启动 ") + row.name}
                            onClick={() => void change(row, running ? "stop" : "start")}
                          >
                            {running ? (
                              <Square size={12} aria-hidden="true" />
                            ) : (
                              <Play size={12} aria-hidden="true" />
                            )}
                            {running ? "停止" : "启动"}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {readOnly && data && rows.length > 0 && (
        <p className="ops-note">当前环境仅支持查看容器、资源和日志。</p>
      )}
      {active && data && detail && !loading && !error && (
        <DockerDetails
          data={data}
          row={detail.row}
          receipt={comparisonReceipt}
          logs={detail.logs}
          close={() => setDetail(null)}
        />
      )}
    </section>
  );
}
