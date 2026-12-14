import { useEffect, useState } from "react";
import type { InventorySnapshot, ProviderId } from "../api/inventory";
import { operationBindings } from "../api/operationPlan";
import { pythonBindings } from "../api/pythonProject";
import type { InventoryTool } from "../lib/inventoryNavigation";
import {
  knownReferences,
  reviewInstallations,
  reviewLifetime,
  type References,
  type RuntimePath,
} from "../lib/installationReview";
import { useModules } from "../lib/modules";
import { useInventory, type InventoryState } from "../lib/useInventory";
import { Button } from "./ui/button";
import "./InstallationReview.css";

const toolNames = { node: "Node.js", python: "Python" };

function useReview(snapshot: InventorySnapshot, tool: InventoryTool) {
  // 来源单独刷新时，各自的观察时间不一定等于快照时间。
  const [, tick] = useState(0);
  const now = Date.now();
  const next = Math.min(
    ...[
      snapshot.observedAt,
      ...(Array.isArray(snapshot.providers) ? snapshot.providers.map((p) => p?.observedAt) : []),
    ]
      .map((t) => t + reviewLifetime)
      .filter((t) => t > now && t <= now + reviewLifetime),
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick((n) => n + 1), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next]);
  return reviewInstallations(snapshot, tool, now);
}

function PathDetails({ row, refs }: { row: RuntimePath; refs?: References | null }) {
  const labels = row.entries.map((item) => {
    const { providerId, packageId } = item.providerPackage;
    return (providerId === "brew" ? "Homebrew" : providerId) + " · " + packageId;
  });
  const references = refs ? knownReferences(row, refs) : [];
  return (
    <div className="runtime-review-path">
      <b>
        {[...new Set(labels)].join(" / ")} · {row.architecture ?? "架构未知"}
      </b>
      <span> · 已验证可执行</span>
      <code>
        <bdi>{row.canonical}</bdi>
      </code>
      {row.onPath && <p>PATH 也指向此文件，建议保留并核对终端用途。</p>}
      {refs !== undefined && row.entries.some((i) => i.ownership === "owned") && (
        <p>已核实管理来源，建议保留并通过原管理器维护。</p>
      )}
      {references.length > 0 && (
        <>
          <p>已有绑定记录，建议保留并核对使用情况。</p>
          {[...new Set(references)].map((value) => (
            <code key={value}>
              <bdi>{value}</bdi>
            </code>
          ))}
        </>
      )}
      {refs && !references.length && <p>未匹配到 Z.Env 绑定，仍可能被外部项目引用。</p>}
    </div>
  );
}

interface HintProps {
  snapshot: InventorySnapshot;
  tool: InventoryTool;
  provider: ProviderId;
  version: string;
  onReturn?: () => void;
}

export function InstallVersionHint({ snapshot, tool, provider, version, onReturn }: HintProps) {
  const { enabled, preview } = useModules();
  const { rows, expired, incomplete } = useReview(snapshot, tool);
  if (!enabled.development || preview || provider === "brew") return null;
  if (expired) return <p>本次清单已过期，请返回清单刷新后再核对已有版本。</p>;
  const matches = rows.filter((row) => row.version === version);
  if (!matches.length) return null;
  const sameChannel =
    !incomplete &&
    matches.some((row) =>
      row.entries.some(
        (item) =>
          item.providerPackage.providerId === provider &&
          item.providerPackage.kind === "runtime" &&
          item.providerPackage.packageId === tool &&
          (item.ownership === "owned" || item.ownership === "observed") &&
          Array.isArray(item.evidence) &&
          item.evidence.some(
            (e) => e.kind === (tool === "node" ? "nodeProbe" : "pythonIsolatedProbe"),
          ),
      ),
    );
  return (
    <section className="runtime-review" aria-label="已有版本核对">
      <strong>
        {toolNames[tool]} {version} 已有安装记录
      </strong>
      <p>
        {sameChannel
          ? "同一来源已验证此版本，可先核对能否复用。"
          : "版本号相同不代表可以替代，请先核对来源和架构。"}
        还需确认构建、项目绑定和隔离用途。继续安装仍按原计划预览。
      </p>
      {matches.map((row) => (
        <PathDetails key={row.platform + ":" + row.canonical} row={row} />
      ))}
      {onReturn && (
        <Button size="sm" variant="outline" onClick={onReturn}>
          返回清单，先不安装
        </Button>
      )}
    </section>
  );
}

function Matches({ snapshot, tool }: { snapshot: InventorySnapshot; tool: InventoryTool }) {
  const { groups, incomplete, expired } = useReview(snapshot, tool);
  const [refs, setRefs] = useState<References | null>();
  const found = groups.length > 0;
  useEffect(() => {
    if (!found) return;
    let live = true;
    const read = async () => {
      try {
        const result: References =
          tool === "python"
            ? { python: await pythonBindings() }
            : { node: await operationBindings() };
        if (live)
          setRefs(Array.isArray("python" in result ? result.python : result.node) ? result : null);
      } catch {
        if (live) setRefs(null);
      }
    };
    queueMicrotask(() => {
      if (live) void read();
    });
    return () => {
      live = false;
    };
  }, [found, tool]);
  if (expired) return <p>清单已过期，请重新核对。</p>;
  return (
    <>
      {incomplete && <p>部分来源或实例证据不足，仅列出本次能核对的记录。</p>}
      {!found ? (
        <p>未发现可并排核对的同版本、同架构路径。</p>
      ) : (
        <>
          <p>同一文件的多个入口只列一次。不同渠道、构建或隔离环境可能都需要保留。</p>
          {refs === undefined && <p>正在核对 Z.Env 绑定…</p>}
          {refs === null && <p>无法读取绑定记录，请先保留并核对项目用途。</p>}
          {groups.map((rows) => (
            <div className="runtime-review-group" key={rows[0].platform + ":" + rows[0].canonical}>
              <strong>
                {toolNames[tool]} {rows[0].version} · {rows[0].architecture} · {rows.length} 个路径
              </strong>
              {rows.map((row) => (
                <PathDetails key={row.platform + ":" + row.canonical} row={row} refs={refs} />
              ))}
            </div>
          ))}
          <p>无法确认哪些磁盘空间由该安装独占，暂不能估算可节省空间。这里不会卸载或改动绑定。</p>
        </>
      )}
    </>
  );
}

function Scan({ tool, state }: { tool: InventoryTool; state: InventoryState }) {
  const { ready, snapshot, loading, error, cancel, cancelling } = state;
  if (loading)
    return (
      <p>
        正在核对 {toolNames[tool]} 的安装来源…
        <Button size="sm" variant="outline" disabled={cancelling} onClick={() => void cancel()}>
          取消核对
        </Button>
      </p>
    );
  if (error)
    return (
      <p role="alert">
        本次未能核对 {toolNames[tool]}，请重试。{error}
      </p>
    );
  return ready && snapshot ? (
    <Matches key={snapshot.requestId} snapshot={snapshot} tool={tool} />
  ) : null;
}

/** 只在显式点击后激活扫描；离开体检或停用模块时由 useInventory 取消并丢弃迟回结果。 */
export function InstallationReview() {
  const [selected, setSelected] = useState<InventoryTool>();
  const node = useInventory(selected === "node", "node");
  const python = useInventory(selected === "python", "python");
  const current = selected === "python" ? python : node;
  return (
    <section className="runtime-review" aria-label="重复安装核对">
      <strong>重复安装核对</strong>
      <p>按需读取安装来源和已有绑定，不修改环境。</p>
      <div className="runtime-review-actions">
        {(["node", "python"] as const).map((tool) => (
          <Button
            key={tool}
            size="sm"
            variant="outline"
            aria-pressed={selected === tool}
            disabled={current.loading}
            onClick={() => {
              if (selected === tool) void current.refresh();
              else setSelected(tool);
            }}
          >
            核对 {toolNames[tool]}
          </Button>
        ))}
      </div>
      {selected && <Scan key={selected} tool={selected} state={current} />}
    </section>
  );
}
