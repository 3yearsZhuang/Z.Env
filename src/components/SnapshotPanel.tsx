// 「环境」页的整机快照区块：把本机现状打包成 TOML，或从快照重建。
// 快照含 mise 已激活工具 + 全局 [env] + brew 软件清单；重建时的工具安装与
// 「环境预设 → 装到整机」共用同一条流式进度通道（mise:install-progress）。
import { useModules } from "../lib/modules";
import { useEffect, useRef, useState } from "react";
import { Download, History } from "lucide-react";
import { confirmWrite } from "../lib/confirm";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  errorMessage,
  onInstallProgress,
  snapshotExport,
  snapshotRestore,
  snapshotPreview,
} from "../api";
import { installChannelGate } from "../lib/installChannel";
import { Button } from "./ui/button";
import SnapshotVersionPreview from "./SnapshotVersionPreview";
import { Panel } from "./ui/panel";

interface Props {
  versionPreviewActive?: boolean;
  /** 重建会改写全局 [env]，完成后回调页面刷新环境变量快照 */
  onRestored?: () => void;
  /** 「装到整机」预设安装进行中——同一安装通道被占用，本区块按钮须禁用 */
  machineInstallBusy?: boolean;
  /** 重建开始/结束时上报通道占用（导出不动安装通道，不上报） */
  onRestoreBusyChange?: (busy: boolean) => void;
}

export default function SnapshotPanel({
  versionPreviewActive,
  onRestored,
  machineInstallBusy,
  onRestoreBusyChange,
}: Props) {
  const [includeEnv, setIncludeEnv] = useState(false);
  const { enabled, catalog, preview } = useModules();
  const [action, setAction] = useState<"export" | "restore" | null>(null);
  const busy = action !== null;
  const [msg, setMsg] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const logRef = useRef<HTMLPreElement | null>(null);
  // 通道占用判定：另一路（预设安装）在跑时禁用入口并提示
  const gate = installChannelGate(busy, machineInstallBusy ?? false, "preset");

  // 重建日志自动滚到底部
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  async function handleExport() {
    if (busy) return;
    setAction("export");
    try {
      const p = await save({
        title: "保存环境快照",
        defaultPath: "zenv-snapshot.toml",
        filters: [{ name: "TOML", extensions: ["toml"] }],
      });
      if (!p) return;
      setMsg("正在导出…");
      setLog([]);
      const s = await snapshotExport(p, includeEnv);
      const runtimePart = s.containersSkipped
        ? " · 容器管理已停用，未采集容器信息"
        : s.runtimeMachines > 0
          ? ` · Linux 机器 ${s.runtimeMachines} 台（仅记录）`
          : "";
      setMsg(
        `已导出 ${s.path}\nmise 工具 ${s.tools} 个 · 全局 env ${s.envVars} 个 · brew 软件 ${s.brewPackages} 个${runtimePart}`,
      );
    } catch (e) {
      setMsg(`导出失败：${errorMessage(e)}`);
    } finally {
      setAction(null);
    }
  }

  async function handleRestore() {
    if (gate.selfBusy || gate.blocked) return;
    setAction("restore");
    onRestoreBusyChange?.(true);
    try {
      const p = await open({
        multiple: false,
        title: "选择环境快照",
        filters: [{ name: "TOML", extensions: ["toml"] }],
      });
      if (!p || typeof p !== "string") return;
      let plan;
      try {
        plan = await snapshotPreview(p);
      } catch (e) {
        setMsg(`预览失败：${errorMessage(e)}`);
        return;
      }
      const summary = Object.entries(plan.tools)
        .map(([name, versions]) => `${name}: ${versions.join(", ")}`)
        .join("\n");
      // 容器层单独成行说明"不恢复"，避免用户以为机器和镜像也一起搬了。
      const runtimeMachines = plan.runtimes?.machines ?? [];
      const runtimePart =
        runtimeMachines.length > 0
          ? `\n容器运行时（仅记录，不会恢复）：${runtimeMachines.map((m) => `${m.engine}/${m.name}`).join("、")}`
          : "";
      if (
        !(await confirmWrite(
          `将恢复这些全局版本：\n${summary || "（无）"}\n环境变量：${plan.envKeys.join(", ") || "（无）"}\nbrew 包：${plan.brewPackages}${runtimePart}\n${plan.warnings.join("\n")}\n已有配置会备份；继续？`,
          { title: "恢复快照" },
        ))
      )
        return;
      const jobId = crypto.randomUUID();
      setLog([]);
      setMsg("重建中，安装工具可能需要几分钟…");
      let unlisten: (() => void) | undefined;
      try {
        unlisten = await onInstallProgress((e) => {
          setLog((prev) => [...prev.slice(-499), `[${e.tool}] ${e.line}`]);
        }, jobId);
      } catch {
        /* 订阅失败不阻断重建，只是没有实时输出 */
      }
      try {
        setMsg(await snapshotRestore(p, plan, jobId));
      } catch (e) {
        setMsg(`重建失败：${errorMessage(e)}`);
      } finally {
        unlisten?.();
        onRestored?.();
      }
    } catch (e) {
      setMsg(`重建失败：${errorMessage(e)}`);
    } finally {
      setAction(null);
      onRestoreBusyChange?.(false);
    }
  }

  return (
    <Panel spacing="none">
      <h2 className="panel-title">整机快照与迁移</h2>
      <p className="setting-desc">
        快照保存已激活的 mise 版本和 Homebrew 软件清单。重建前会预览变更，Homebrew 软件需另行运行{" "}
        <code>brew bundle</code>。{!enabled.containers && "容器管理已停用，导出时跳过容器信息。"}
      </p>
      <label className="snapshot-env">
        <input
          type="checkbox"
          disabled={busy}
          checked={includeEnv}
          onChange={(e) => setIncludeEnv(e.target.checked)}
        />{" "}
        导出包含全局环境变量（可能含密钥，请妥善保管）
      </label>
      <div className="snapshot-actions">
        <Button variant="default" onClick={handleExport} disabled={busy}>
          <Download size={15} aria-hidden="true" />
          {action === "export" ? "导出中…" : "导出快照"}
        </Button>
        <Button
          variant="secondary"
          onClick={handleRestore}
          disabled={gate.selfBusy || gate.blocked}
          title={gate.blockHint ?? undefined}
        >
          <History size={15} aria-hidden="true" />
          {action === "restore" ? "重建准备或进行中…" : "从快照重建"}
        </Button>
        {gate.blockHint && <span className="pill muted">{gate.blockHint}</span>}
      </div>
      {enabled.development &&
        versionPreviewActive &&
        catalog?.platform === "macos" &&
        !preview &&
        !busy && <SnapshotVersionPreview key={catalog.revision} />}
      {msg && (
        <p
          className="snapshot-feedback"
          role={/^(导出|预览|重建)失败/.test(msg) ? "alert" : "status"}
        >
          {msg}
        </p>
      )}
      {log.length > 0 && (
        <pre className="terminal snapshot-feedback" ref={logRef} tabIndex={0} aria-label="重建日志">
          {log.join("\n")}
        </pre>
      )}
    </Panel>
  );
}
