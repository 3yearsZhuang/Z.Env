import { useEffect, useId, useRef } from "react";
import { useInventory } from "../lib/useInventory";
import type { CatalogReadState } from "../lib/catalogEvidence";
import { completeJavaSource as complete, javaSources as SOURCES } from "../lib/javaSources";
import { ChevronDown, RefreshCw } from "lucide-react";
import "./InventoryPanel.css";
import "./JavaInventoryPanel.css";
import { Button } from "./ui/button";

const HEALTH = { healthy: "已验证可执行", unverified: "未验证", broken: "异常" };
const OWNERSHIP = { owned: "已确认归属", observed: "仅观测", unknown: "归属未知" };

interface Props {
  active: boolean;
  focusRequest: number;
  refreshRequest: number;
  onReadState: (state: CatalogReadState) => void;
}

/** Java 本轮只有只读来源扫描；不提供安装、卸载、绑定或计划入口。 */
export default function JavaInventoryPanel({
  active,
  focusRequest,
  refreshRequest,
  onReadState,
}: Props) {
  const state = useInventory(active, "java");
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef(0);
  const refreshed = useRef(refreshRequest);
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

  const records = state.snapshot?.installations.filter((i) => i.toolId === "java") ?? [];
  const providers = state.snapshot?.providers ?? [];
  const stale = !active || state.loading || Boolean(state.error);
  const allComplete =
    !stale && SOURCES.every((s) => complete(providers.find((p) => p.providerId === s.id)));

  return (
    <section
      className="inventory-panel java-inventory"
      aria-labelledby={`${panelId}-heading`}
      aria-busy={state.loading}
    >
      <div className="inventory-head">
        <h2 ref={heading} tabIndex={-1} id={`${panelId}-heading`} aria-label="Java 本机清单">
          安装来源
        </h2>
        <div className="inventory-actions">
          <Button
            size="sm"
            variant="outline"
            aria-label="刷新 Java 来源"
            disabled={!active || state.loading}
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
              {state.cancelling ? "Java 取消中…" : "取消 Java 刷新"}
            </Button>
          )}
        </div>
      </div>
      <div className="inventory-body">
        {state.loading && (
          <p className="inventory-progress" role="status">
            {state.waiting ? "等待旧读取结束后扫描 Java…" : "正在读取 Java 来源…"}
          </p>
        )}
        {state.error && (
          <p className="inventory-feedback" role="alert">
            Java 来源读取失败：{state.error}。
            {state.snapshot ? "当前显示上次读取结果。" : "请重试读取。"}
          </p>
        )}
        <div className="inventory-sources java-source-grid">
          {SOURCES.map((source) => {
            const report = providers.find((p) => p.providerId === source.id);
            const count = records.filter(
              (record) => record.providerPackage.providerId === source.id,
            ).length;
            const confirmed = !stale && complete(report);
            const label = `${confirmed ? "刷新" : "重试"} ${source.name} Java 来源`;
            return (
              <section
                key={source.id}
                className="inventory-source"
                aria-label={`${source.name} Java 来源`}
              >
                <div className="inventory-source-head">
                  <h3>{source.name}</h3>
                  <button
                    type="button"
                    className="inventory-source-refresh"
                    aria-label={label}
                    title={label}
                    disabled={!active || state.loading}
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
              ? "本次受支持来源中未观察到 Java 安装，不代表系统中绝对不存在。"
              : "尚无 Java 安装记录；来源未完整确认，不能判定未安装。"}
          </p>
        )}
        <ul className="inventory-instances java-instance-list">
          {records.map((item) => (
            <li key={item.installationId} className="inventory-instance">
              <details>
                <summary>
                  <span className="inventory-instance-main">
                    <span className="inventory-instance-title">
                      <strong>{item.version ?? "版本未知"}</strong>
                      <span
                        className="java-health"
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
                  <p>
                    探针只核对版本、架构与 java.home
                    指向的真实文件；来源健康不代表项目或终端正在使用。
                  </p>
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
        <p className="inventory-footnote">
          Java 本轮只提供 mise、Homebrew 与 PATH 的只读来源扫描；安装、卸载、绑定与配方均未开放。
          未登记的布局（例如 ~/Library/Java/JavaVirtualMachines）不在本次覆盖范围内。
        </p>
      </div>
    </section>
  );
}
