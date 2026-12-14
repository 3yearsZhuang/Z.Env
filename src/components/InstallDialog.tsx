import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  listRemoteVersions,
  listRemoteVersionsAsdf,
  listRemoteVersionsGithub,
  listRemoteVersionsOfficial,
  installVersionStreaming,
  managedAdopt,
  managedList,
  type ManagedEntry,
  managedUnadopt,
  onInstallProgress,
  operationCancel,
  errorMessage,
  ToolInfo,
  ToolSource,
} from "../api";
import { ChevronDown } from "lucide-react";
import "./InstallDialog.css";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Notice } from "./ui/notice";
import { StateBlock } from "./ui/state-block";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

interface Props {
  tool: ToolInfo;
  /** 该工具被其他工具（nvm/pyenv 等）托管的版本 */
  external?: ToolSource[];
  onClose: () => void;
  onDone: (message: string) => void;
}

type RemoteSource = "mise" | "asdf" | "github" | "official";

const SOURCE_LABEL: Record<RemoteSource, string> = {
  mise: "mise 官方",
  asdf: "ASDF 插件",
  github: "GitHub Releases",
  official: "官方生态源",
};

// 各源读取函数
const SOURCE_FETCH: Record<RemoteSource, (tool: string) => Promise<string[]>> = {
  mise: listRemoteVersions,
  asdf: listRemoteVersionsAsdf,
  github: listRemoteVersionsGithub,
  official: listRemoteVersionsOfficial,
};
// 自动回退顺序：用户所选源优先，其后按此补序
const SOURCE_ORDER: RemoteSource[] = ["mise", "official", "github", "asdf"];

export default function InstallDialog({ tool, external, onClose, onDone }: Props) {
  const sourceSelectId = useId();
  const remoteSelectId = useId();
  const manualInputId = useId();

  const [remote, setRemote] = useState<string[]>([]);
  const [source, setSource] = useState<RemoteSource>("mise");
  const [usedSource, setUsedSource] = useState<RemoteSource>("mise");
  const [loadingRemote, setLoadingRemote] = useState(true);
  const [selected, setSelected] = useState("");
  const [manual, setManual] = useState("");
  const [busy, setBusy] = useState(false);
  const [adopting, setAdopting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string>("");
  const [finished, setFinished] = useState(false);
  const [showAllVersions, setShowAllVersions] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [managed, setManaged] = useState<ManagedEntry[] | null>(null);
  const [managedError, setManagedError] = useState("");
  const [revision, setRevision] = useState(0);
  const [showCli, setShowCli] = useState(false);
  const [confirm, setConfirm] = useState<{ source: ToolSource; entry?: ManagedEntry } | null>(null);
  const progressRef = useRef<HTMLPreElement>(null);
  const needsManifest = external?.some((s) => s.path && s.manager !== "system");

  // 接管关系由桌面端维护。读取失败时保留安装入口，但不猜测版本的接管状态。
  useEffect(() => {
    if (!needsManifest) return;
    let alive = true;
    setManagedError("");
    setManaged(null);
    managedList().then(
      (entries) => {
        if (alive) setManaged(entries);
      },
      (e) => {
        if (alive) setManagedError(errorMessage(e) || "未收到接管记录");
      },
    );
    return () => {
      alive = false;
    };
  }, [needsManifest, tool.name, revision]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoadingRemote(true);
      setShowAllVersions(false);
      setError(null);
      // 用户所选源优先，其后按固定顺序自动回退，取首个非空结果
      const ordered = [source, ...SOURCE_ORDER.filter((s) => s !== source)];
      let found: string[] = [];
      let used: RemoteSource | null = null;
      for (const s of ordered) {
        if (!alive) return;
        try {
          const v = await SOURCE_FETCH[s](tool.name);
          if (v && v.length > 0) {
            found = v;
            used = s;
            break;
          }
        } catch {
          // 该源不可用，继续尝试下一源
        }
      }
      if (!alive) return;
      setUsedSource(used ?? source);
      setRemote(found);
      const installed = new Set(tool.versions.map((v) => v.version));
      const candidate = found.find((v) => !installed.has(v));
      setSelected(candidate ?? "");
      setLoadingRemote(false);
    })();
    return () => {
      alive = false;
    };
  }, [tool, source]);

  const jobId = useRef<string | null>(null);

  // 订阅安装进度事件；只在安装期捕获当前工具相关行
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let alive = true;
    (async () => {
      try {
        unlisten = await onInstallProgress((p) => {
          if (alive && p.jobId === jobId.current) {
            setProgress((prior) =>
              [...prior.split("\n").slice(-499), p.line].join("\n").trimStart(),
            );
          }
        });
      } catch {
        // 进度订阅不可用时，仍可等待安装命令返回最终结果。
      }
      if (!alive) unlisten?.();
    })();
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [tool.name]);

  // 进度自动滚动到底部
  useEffect(() => {
    if (progressRef.current) {
      progressRef.current.scrollTop = progressRef.current.scrollHeight;
    }
  }, [progress, showCli]);

  const versionToInstall = manual.trim() || selected;

  const availableVersions = useMemo(() => {
    const installed = new Set(tool.versions.map((v) => v.version));
    return remote.filter((v) => !installed.has(v));
  }, [remote, tool.versions]);

  const filteredRemote = showAllVersions ? availableVersions : availableVersions.slice(0, 12);

  async function handleInstall() {
    if (busy || finished || !versionToInstall) return;
    setBusy(true);
    setAdopting(null);
    setFinished(false);
    setCancelling(false);
    setProgress("");
    setError(null);
    try {
      // 流式安装：await 期间事件会持续更新 progress
      jobId.current = crypto.randomUUID();
      await installVersionStreaming(tool.name, versionToInstall, jobId.current);
      setFinished(true);
      onDone("安装完成");
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setFinished(false);
    } finally {
      jobId.current = null;
      setBusy(false);
    }
  }

  async function changeAdoption() {
    if (!confirm || busy) return;
    const { source, entry } = confirm;
    const label = `${tool.name}@${source.version}`;
    const action = entry ? "解除接管" : "接管";
    setConfirm(null);
    setBusy(true);
    setAdopting(`正在${action} ${label}…`);
    setError(null);
    try {
      if (entry) {
        // 解除命令只接收工具和版本，确认后再核对一次实际来源。
        const current = (await managedList()).find(
          (item) => item.tool === tool.name && item.version === source.version,
        );
        if (current?.target !== entry.target || current.manager !== entry.manager)
          throw new Error("接管来源已变化，请核对更新后的记录。");
        await managedUnadopt(tool.name, source.version);
      } else {
        await managedAdopt(tool.name, source.version, source.manager, source.path);
      }
      onDone(`已${action} ${label}`);
    } catch (e) {
      setError(`${action} ${label} 失败：${errorMessage(e)}`);
    } finally {
      setManaged(null);
      setRevision((value) => value + 1);
      setAdopting(null);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="install-dialog w-[460px] p-0" showClose={!busy}>
        <div className="dialog-head">
          <DialogTitle>安装 {tool.name}</DialogTitle>
          <DialogDescription>选择一个远程版本，或手动指定 mise 版本。</DialogDescription>
        </div>

        {error && (
          <Notice tone="error" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        )}
        <div className="dialog-body">
          {!busy && (
            <>
              <div className="install-field">
                <label className="field-label" htmlFor={sourceSelectId}>
                  远程源
                </label>
                <select
                  id={sourceSelectId}
                  className="input"
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value as RemoteSource);
                    setSelected("");
                  }}
                >
                  <option value="mise">mise 官方</option>
                  <option value="asdf">ASDF 插件</option>
                  <option value="github">GitHub Releases</option>
                  <option value="official">官方生态源</option>
                </select>
              </div>
              {!loadingRemote && remote.length > 0 && usedSource !== source && (
                <div className="dialog-tip">
                  当前版本列表来自：{SOURCE_LABEL[usedSource]}
                  {usedSource !== source ? "（自动回退）" : ""}
                </div>
              )}
              {loadingRemote ? (
                <StateBlock size="sm">正在获取远程版本列表…</StateBlock>
              ) : filteredRemote.length > 0 ? (
                <>
                  <div className="install-field">
                    <div className="install-choice-head">
                      <label className="field-label" htmlFor={remoteSelectId}>
                        选择远程版本
                      </label>
                      {!showAllVersions && availableVersions.length > filteredRemote.length && (
                        <Button size="xs" variant="link" onClick={() => setShowAllVersions(true)}>
                          显示全部 {availableVersions.length} 个版本
                        </Button>
                      )}
                    </div>
                    <select
                      id={remoteSelectId}
                      className="input"
                      value={manual.trim() ? "" : selected}
                      onChange={(e) => {
                        setSelected(e.target.value);
                        setManual("");
                      }}
                    >
                      {manual.trim() && (
                        <option value="" disabled>
                          使用手动输入的版本
                        </option>
                      )}
                      {filteredRemote.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <StateBlock size="sm">
                  {remote.length
                    ? "远程列表中的版本均已安装"
                    : "无法自动获取远程版本，可手动输入版本号"}
                </StateBlock>
              )}

              <div className="install-field">
                <label className="field-label" htmlFor={manualInputId}>
                  或手动输入版本号
                </label>
                <Input
                  id={manualInputId}
                  placeholder="例如 22.23.2、latest"
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                />
              </div>
              {external && external.length > 0 && (
                <>
                  <h3 className="field-label">接管已有版本</h3>
                  <div className="dialog-tip">
                    将已有目录接入 mise，无需下载。Homebrew 来源变更后，请在环境体检中核对并修复。
                  </div>
                  {managedError && (
                    <Notice tone="warn">
                      接管记录读取失败。{managedError}{" "}
                      <button
                        className="link-btn"
                        onClick={() => setRevision((value) => value + 1)}
                      >
                        重新读取
                      </button>
                    </Notice>
                  )}
                  <div className="adopt-list">
                    {external.map((s, i) => {
                      // 系统组件（/usr/bin、Xcode CLT 等）没有独立版本目录，无法接管；
                      // brew 走托管模式（应用维护软链 + 对账自愈），其余直连
                      const adoptable = !!s.path && s.manager !== "system";
                      const entry = managed?.find(
                        (item) => item.tool === tool.name && item.version === s.version,
                      );
                      const sameSource =
                        entry?.manager === s.manager &&
                        (entry.target === s.path ||
                          (s.manager === "brew" &&
                            entry.target === s.path + "/libexec/openjdk.jdk/Contents/Home"));
                      const otherSource = entry && !sameSource;
                      return (
                        <div className="adopt-row" key={i}>
                          <span className="adopt-info" title={s.path}>
                            {s.manager} · {s.version}
                            {sameSource && !entry.healthy && " · 需要检查"}
                          </span>
                          {adoptable ? (
                            <Button
                              size="sm"
                              variant={entry ? "outline" : "secondary"}
                              disabled={busy || !managed || !!otherSource}
                              onClick={() => setConfirm({ source: s, entry })}
                              title={entry?.target || s.path}
                            >
                              {managedError
                                ? "状态未知"
                                : !managed
                                  ? "核对中…"
                                  : otherSource
                                    ? "已接管其他来源"
                                    : entry
                                      ? "解除接管"
                                      : "接管"}
                            </Button>
                          ) : (
                            <span className="pill muted small">无独立目录 · 不可接管</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}

          {busy && (
            <div className="install-area">
              <div className="install-title">
                {adopting ?? `正在安装 ${tool.name}@${versionToInstall}`}
                {finished && <span className="pill active small">完成</span>}
              </div>
              <div className="progress-track">
                <div className="progress-fill" />
              </div>
              <button
                type="button"
                className="cli-toggle"
                aria-expanded={showCli}
                onClick={() => setShowCli((c) => !c)}
              >
                {showCli ? "收起 CLI 输出" : "展开 CLI 输出"}
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {showCli && (
                <pre className="terminal" ref={progressRef}>
                  {adopting || progress || "开始下载…"}
                </pre>
              )}
            </div>
          )}
        </div>

        <div className="dialog-foot">
          {busy && !adopting && jobId.current && (
            <Button
              variant="secondary"
              disabled={cancelling}
              onClick={() => {
                setCancelling(true);
                operationCancel(jobId.current!).catch((e) => {
                  setCancelling(false);
                  setError(errorMessage(e));
                });
              }}
            >
              {cancelling ? "正在取消…" : "取消安装"}
            </Button>
          )}
          {!busy && (
            <Button variant="secondary" onClick={onClose}>
              取消
            </Button>
          )}
          {!busy && (
            <Button
              variant="default"
              onClick={handleInstall}
              disabled={!versionToInstall || finished}
            >
              安装 {versionToInstall}
            </Button>
          )}
        </div>

        {confirm && (
          <Dialog open onOpenChange={(open) => !open && setConfirm(null)}>
            <DialogContent className="w-[400px] p-0">
              <div className="dialog-head">
                <DialogTitle>确认调整接管关系</DialogTitle>
              </div>
              <div className="dialog-body">
                <DialogDescription>
                  {confirm.entry
                    ? "解除以下目录与 mise 的接管关系，保留原目录。"
                    : "将以下目录接入 mise，无需重新下载。"}
                </DialogDescription>
                <strong>
                  {tool.name}@{confirm.source.version} · {confirm.source.manager}
                </strong>
                <code className="adopt-path">{confirm.entry?.target ?? confirm.source.path}</code>
              </div>
              <div className="dialog-foot">
                <Button variant="secondary" disabled={busy} onClick={() => setConfirm(null)}>
                  取消
                </Button>
                <Button variant="default" disabled={busy} onClick={() => void changeAdoption()}>
                  确认
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  );
}
