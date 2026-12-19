import { humanBytes } from "../lib/bytes";
export { humanBytes } from "../lib/bytes";
import { useState } from "react";
import { confirmWrite } from "../lib/confirm";
import { AlertCircle, Boxes, Container, Info, LoaderCircle, RefreshCw } from "lucide-react";
import {
  errorMessage,
  runtimeContextExecute,
  runtimeContextPlan,
  runtimeOverview,
  type RuntimeEngine,
  type RuntimeMachine,
} from "../api";
import { StateBlock } from "./ui/state-block";
import { Button } from "./ui/button";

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
  /** 切换成功后重新读取：context 变了，引擎/机器视图要跟着更新。 */
  onSwitched?: () => void;
}

/** 仅允许通过已签发的操作计划切换 Docker 上下文。 */
export function RuntimeSection({ data, loading, error, onRetry, onSwitched }: RuntimeSectionProps) {
  // 切换 context 是本页唯一的写操作：走操作计划，先预览再执行。
  const [switching, setSwitching] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState("");
  const [switchNotice, setSwitchNotice] = useState("");

  async function handleSwitch(target: string) {
    if (switching || loading || error) return;
    let submitted = false;
    setSwitching(target);
    setSwitchError("");
    setSwitchNotice("");
    try {
      // 先签发计划：后端会校验目标存在、记录配置指纹；此处不写任何文件。
      const plan = await runtimeContextPlan(target);
      if (!plan.capability.canExecute) {
        throw new Error(plan.capability.reason ?? "该切换当前不可执行");
      }
      const confirmed = await confirmWrite(
        [
          `将切换 Docker context：${plan.configurationChange}`,
          `影响：${plan.impact.join("；")}`,
          `回滚：${plan.rollback}`,
          "继续？",
        ].join("\n"),
        { title: "切换 Docker context" },
      );
      if (!confirmed) {
        setSwitchNotice("已取消，未做任何修改。");
        return;
      }
      submitted = true;
      const record = await runtimeContextExecute(plan.planId);
      if (record.status === "completed") {
        setSwitchNotice(`已切换到 ${target}。`);
      } else {
        const rollback = {
          completed: "已恢复原配置。",
          conflict: "配置已被其他进程修改，未覆盖冲突内容。请检查当前配置。",
          failed: "回滚失败，请检查当前配置。",
        };
        const reason = {
          running: "仍在处理中，请刷新查看结果。",
          partial: "切换未全部完成。",
          failed: "切换失败。",
          cancelled: "切换已取消。",
          interrupted: "切换已中断。",
        };
        setSwitchError(
          reason[record.status] + (record.compensation ? rollback[record.compensation] : ""),
        );
      }
    } catch (e) {
      setSwitchError(`切换失败：${errorMessage(e)}`);
    } finally {
      setSwitching(null);
      if (submitted) onSwitched?.();
    }
  }

  const engines = data?.engines ?? [];
  const presentEngines = engines.filter((engine) => engine.present);
  const machines = data?.machines ?? [];
  const contexts = data?.contexts ?? [];
  const storage = data?.storage ?? [];

  return (
    <section className="ops-panel" aria-labelledby="ops-runtimes-title">
      <div className="ops-panel-head">
        <div className="ops-section-title">
          <h2 id="ops-runtimes-title" tabIndex={-1}>
            容器运行时
          </h2>
          {presentEngines.length > 0 && <span>{presentEngines.length} 个引擎</span>}
        </div>
        <Button
          variant="outline"
          size="sm"
          className="ops-button"
          onClick={() => {
            setSwitchError("");
            setSwitchNotice("");
            onRetry();
          }}
          disabled={loading || switching !== null}
          aria-label={error ? "重试容器运行时" : "刷新容器运行时"}
        >
          <RefreshCw size={14} className={loading ? "state-spinning" : ""} aria-hidden="true" />
          {loading ? "读取中" : error ? "重试" : "刷新"}
        </Button>
      </div>

      {error && (
        <div className="ops-feedback ops-feedback-error" role="alert">
          <AlertCircle size={17} aria-hidden="true" />
          <div>
            <strong>容器运行时读取失败</strong>
            <p>{error}</p>
            {data && <p>当前展示上次读取的结果，请重试以获取最新状态。</p>}
          </div>
        </div>
      )}

      <div aria-busy={loading}>
        {loading && !data && (
          <StateBlock
            icon={LoaderCircle}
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

        {data && (
          <section aria-label="本机虚拟机清单核对">
            <p className="setting-desc">
              以下只说明提供方本次返回的清单，不代表没有其他虚拟机，也不反映实时资源使用。 Docker
              context 不参与此核对；WSL 不提供此项判定。
            </p>
            {(data.machineReports ?? []).length ? (
              <ul>
                {data.machineReports?.map(({ provider, coverage }) => (
                  <li key={provider}>
                    {provider}：
                    {
                      {
                        reportedEmpty: "本次返回空清单",
                        reportedRows: "本次返回机器条目",
                        unavailable: "本次清单不可用",
                        invalid: "本次清单不完整或格式不可核对",
                      }[coverage]
                    }
                  </li>
                ))}
              </ul>
            ) : (
              <p>未获得提供方清单核对结果。</p>
            )}
          </section>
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

        {switchError && (
          <div className="ops-feedback ops-feedback-error" role="alert">
            <AlertCircle size={17} aria-hidden="true" />
            <p>{switchError}</p>
          </div>
        )}
        {switchNotice && (
          <div className="ops-feedback ops-feedback-success" role="status">
            <p>{switchNotice}</p>
          </div>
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
                      {context.endpoint || "未报告端点"}
                    </p>
                    {context.error && <p className="ops-item-meta">{context.error}</p>}
                  </div>
                  {!context.current && (
                    <div className="ops-actions">
                      {switching === context.name ? (
                        <span className="ops-operation" role="status">
                          <LoaderCircle size={15} className="state-spinning" aria-hidden="true" />
                          切换中…
                        </span>
                      ) : (
                        <Button
                          variant="secondary"
                          className="ops-button"
                          disabled={
                            loading || !!error || switching !== null || context.error !== null
                          }
                          onClick={() => void handleSwitch(context.name)}
                          aria-label={`切换到这个 context：${context.name}`}
                          title={
                            context.error ? "该 context 当前不可用，请先启动对应引擎" : undefined
                          }
                        >
                          切换
                        </Button>
                      )}
                    </div>
                  )}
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
