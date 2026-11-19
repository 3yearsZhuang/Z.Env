import { AlertCircle, Boxes, Container, Info, RefreshCw } from "lucide-react";
import { runtimeOverview, type RuntimeEngine, type RuntimeMachine } from "../api";
import { StateBlock } from "./ui/state-block";

/** 引擎状态到徽章文案与色调的映射。unknown 不冒充 stopped。 */
export function engineStateView(state: RuntimeEngine["state"]): {
  label: string;
  tone: string;
} {
  switch (state) {
    case "running":
      return { label: "运行中", tone: "success" };
    case "stopped":
      return { label: "未连接", tone: "error" };
    case "unknown":
      return { label: "状态未知", tone: "muted" };
    case "missing":
    default:
      return { label: "未安装", tone: "muted" };
  }
}

/** 机器状态透传引擎原词；只对已知词做中文映射，其余原样显示。 */
export function machineStateView(state: string): { label: string; tone: string } {
  switch (state.toLowerCase()) {
    case "running":
      return { label: "运行中", tone: "success" };
    case "stopped":
      return { label: "已停止", tone: "muted" };
    case "starting":
      return { label: "启动中", tone: "muted" };
    case "stopping":
      return { label: "停止中", tone: "muted" };
    case "unknown":
      return { label: "状态未知", tone: "muted" };
    default:
      return { label: state || "状态未知", tone: "muted" };
  }
}

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/** 单台机器的资源摘要：只拼接确实存在的字段，缺项不补零。 */
export function machineMeta(machine: RuntimeMachine): string {
  const parts: string[] = [machine.engine];
  if (machine.osRelease) parts.push(machine.osRelease);
  else if (machine.distro) parts.push(machine.distro);
  if (machine.arch) parts.push(machine.arch);
  if (machine.cpus) parts.push(`${machine.cpus} vCPU`);
  if (machine.memoryMib) parts.push(humanBytes(machine.memoryMib * 1024 ** 2));
  if (machine.isolated) parts.push("隔离网络");
  return parts.join(" · ");
}

interface RuntimeSectionProps {
  data: Awaited<ReturnType<typeof runtimeOverview>> | null;
  loading: boolean;
  error: string;
  onRetry: () => void;
}

/** 容器运行时只读区块：引擎、Linux 机器、Docker context 与数据占用。
 *  有意不提供任何启停/创建/删除按钮——写操作必须另行走操作计划签发。 */
export function RuntimeSection({ data, loading, error, onRetry }: RuntimeSectionProps) {
  const engines = data?.engines ?? [];
  const presentEngines = engines.filter((engine) => engine.present);
  const machines = data?.machines ?? [];
  const contexts = data?.contexts ?? [];
  const storage = data?.storage ?? [];

  return (
    <section className="ops-panel" aria-labelledby="ops-runtimes-title">
      <div className="ops-panel-head">
        <div className="ops-section-title">
          <Container size={19} aria-hidden="true" />
          <div>
            <h2 id="ops-runtimes-title">容器运行时</h2>
            <p>查看引擎、Linux 机器与 Docker 上下文；本页只读，不启停引擎。</p>
          </div>
        </div>
        <button
          className="btn ops-button"
          onClick={onRetry}
          disabled={loading}
          aria-label="刷新容器运行时"
        >
          <RefreshCw size={14} className={loading ? "state-spinning" : ""} aria-hidden="true" />
          {loading ? "读取中" : "刷新"}
        </button>
      </div>

      {error && (
        <div className="ops-feedback ops-feedback-error" role="alert">
          <AlertCircle size={17} aria-hidden="true" />
          <div>
            <strong>容器运行时读取失败</strong>
            <p>{error}</p>
            {data && <p>当前展示上次读取的结果，请重试以获取最新状态。</p>}
          </div>
          <button className="btn ops-button" disabled={loading} onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" />
            重试
          </button>
        </div>
      )}

      <div aria-busy={loading}>
        {loading && !data && (
          <StateBlock
            icon={Container}
            spinning
            title="正在探测容器运行时"
            detail="引擎未启动时单条命令可能等待数秒。"
          />
        )}

        {data && presentEngines.length === 0 && (
          <StateBlock
            icon={Container}
            title="未检测到容器运行时"
            detail="可安装 OrbStack（macOS）、Podman Desktop 或 Docker Desktop 后回来刷新。"
          />
        )}

        {presentEngines.length > 0 && (
          <ul className="ops-list" aria-label="容器引擎列表">
            {presentEngines.map((engine) => {
              const state = engineStateView(engine.state);
              return (
                <li className="ops-row" key={engine.id}>
                  <span className={`ops-item-icon ops-item-icon-${state.tone}`}>
                    <Boxes size={18} aria-hidden="true" />
                  </span>
                  <div className="ops-item-info">
                    <div className="ops-item-heading">
                      <h3>{engine.name}</h3>
                      <span className={`ops-badge ops-badge-${state.tone}`}>
                        <span className="ops-status-dot" />
                        {state.label}
                      </span>
                    </div>
                    <p className="ops-item-meta">
                      {engine.kind}
                      {engine.version ? ` · ${engine.version}` : ""}
                    </p>
                    <p className="ops-item-meta">{engine.detail}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {data && machines.length > 0 && (
          <>
            <h3 className="ops-subhead" id="ops-runtimes-machines">
              Linux 机器
            </h3>
            <ul className="ops-list" aria-labelledby="ops-runtimes-machines">
              {machines.map((machine) => {
                const state = machineStateView(machine.state);
                return (
                  <li className="ops-row" key={`${machine.engine}::${machine.name}`}>
                    <span className={`ops-item-icon ops-item-icon-${state.tone}`}>
                      <Container size={18} aria-hidden="true" />
                    </span>
                    <div className="ops-item-info">
                      <div className="ops-item-heading">
                        <h3>{machine.name}</h3>
                        <span className={`ops-badge ops-badge-${state.tone}`}>
                          <span className="ops-status-dot" />
                          {state.label}
                        </span>
                      </div>
                      <p className="ops-item-meta">{machineMeta(machine)}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {data && contexts.length > 0 && (
          <>
            <h3 className="ops-subhead" id="ops-runtimes-contexts">
              Docker 上下文
            </h3>
            <ul className="ops-list" aria-labelledby="ops-runtimes-contexts">
              {contexts.map((context) => (
                <li className="ops-row" key={context.name}>
                  <span
                    className={`ops-item-icon ${context.error ? "ops-item-icon-error" : "ops-item-icon-muted"}`}
                  >
                    <Boxes size={18} aria-hidden="true" />
                  </span>
                  <div className="ops-item-info">
                    <div className="ops-item-heading">
                      <h3>{context.name}</h3>
                      {context.current && (
                        <span className="ops-badge ops-badge-success">
                          <span className="ops-status-dot" />
                          当前
                        </span>
                      )}
                      {context.error && (
                        <span className="ops-badge ops-badge-error">
                          <span className="ops-status-dot" />
                          异常
                        </span>
                      )}
                    </div>
                    <p className="ops-item-meta ops-path" title={context.endpoint}>
                      {context.endpoint || "未报告 endpoint"}
                    </p>
                    {context.error && <p className="ops-item-meta">{context.error}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {data && storage.length > 0 && (
          <>
            <h3 className="ops-subhead" id="ops-runtimes-storage">
              数据占用
            </h3>
            <ul className="ops-list" aria-labelledby="ops-runtimes-storage">
              {storage.map((item) => (
                <li className="ops-row" key={item.path}>
                  <span className="ops-item-icon">
                    <Container size={18} aria-hidden="true" />
                  </span>
                  <div className="ops-item-info">
                    <div className="ops-item-heading">
                      <h3>{item.engine}</h3>
                    </div>
                    <p className="ops-item-meta ops-path" title={item.path}>
                      {item.path}
                    </p>
                  </div>
                  <div className="ops-cache-actions">
                    <span
                      className="ops-size"
                      title={
                        item.approx ? "体积为统计下限，实际占用可能更大" : "按稀疏磁盘实际分配统计"
                      }
                    >
                      {`${item.approx ? "≥ " : ""}${humanBytes(item.sizeBytes)}`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {(data?.notes ?? []).map((note) => (
        <div className="ops-note" key={note}>
          <Info size={15} aria-hidden="true" />
          <p>{note}</p>
        </div>
      ))}
    </section>
  );
}
