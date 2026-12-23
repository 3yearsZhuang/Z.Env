import UpdaterManifestReview from "./UpdaterManifestReview";
import { SearchBinding } from "./WorkspaceSearch";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  Download,
  History,
  Layers,
  LoaderCircle,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import {
  enable as enableAutostart,
  disable as disableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import { version as packageVersion } from "../../package.json";
import { errorMessage, historyList, type HistoryEntry } from "../api";
import { StateBlock } from "./ui/state-block";
import { Notice } from "./ui/notice";
import { Button } from "./ui/button";
import { Panel } from "./ui/panel";
import { useModules } from "../lib/modules";
import type { SettingsPane } from "../lib/nav";
import { WorkspaceChoice, WorkspaceChoices } from "./ui/workspace-choices";
import { Switch } from "./ui/switch";
import { WorkspaceHeader } from "./Navigation";
import ModuleCenter from "./ModuleCenter";
import "./SettingsView.css";

const OP_KINDS: Record<string, string> = {
  install: "安装",
  "install-all": "项目安装",
  uninstall: "卸载",
  use: "切换",
  adopt: "接入",
  unadopt: "解除接入",
  reconcile: "修复配置",
  "doctor-fix": "体检修复",
  "env-set": "环境写入",
  "env-remove": "环境移除",
  "sys-install": "软件安装",
  "sys-uninstall": "软件卸载",
  service: "服务操作",
  "cache-clean": "缓存清理",
  "snapshot-export": "快照导出",
  "snapshot-restore": "快照重建",
  "preset-export": "预设导出",
  "preset-import": "预设导入",
};

const LINKS = [
  { label: "项目主页", url: "https://github.com/3yearsZhuang/Z.Env" },
  { label: "作者主页", url: "https://github.com/3yearsZhuang" },
  { label: "mise 文档", url: "https://mise.jdx.dev" },
  { label: "安装 mise", url: "https://mise.jdx.dev/getting-started.html" },
  { label: "mise 源码", url: "https://github.com/jdx/mise" },
];

const EASTER_CLICKS = 6;
const PAGE_SIZE = 8;
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function StartupSetting() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");

  const readId = useRef(0);

  // 初次读取失败时不能显示「已关闭」，也不能基于未知值写回系统。
  async function read() {
    const request = ++readId.current;
    setPending(true);
    setFailure("");
    try {
      const next = await isAutostartEnabled();
      if (request === readId.current) setEnabled(next);
    } catch (error) {
      if (request === readId.current) setFailure(`无法读取开机自启设置：${errorMessage(error)}`);
    } finally {
      if (request === readId.current) setPending(false);
    }
  }

  useEffect(() => {
    void read();
  }, []);

  async function change(next: boolean) {
    if (pending || enabled === null) return;
    setPending(true);
    setFailure("");
    try {
      await (next ? enableAutostart() : disableAutostart());
      setEnabled(next);
    } catch (error) {
      setFailure(`设置开机自启失败：${errorMessage(error)}`);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="preferences-row">
      <div className="preferences-text">
        <h3>开机自启</h3>
        <p>登录系统时自动启动 Z.Env 并常驻托盘。</p>
        {failure && <p role="alert">{failure}</p>}
      </div>
      <div className="preferences-actions">
        {enabled === null ? (
          failure ? (
            <Button variant="outline" size="sm" onClick={read}>
              重新读取
            </Button>
          ) : (
            <span role="status">读取中…</span>
          )
        ) : (
          <>
            <span role="status">{pending ? "保存中…" : enabled ? "已开启" : "已关闭"}</span>
            <Switch
              checked={enabled}
              disabled={pending}
              onCheckedChange={change}
              aria-label="开机自启"
            />
          </>
        )}
      </div>
    </div>
  );
}

type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "installing"
  | "current"
  | "failed"
  | "installed";

function UpdateSetting({ onEaster }: { onEaster: () => void }) {
  const [version, setVersion] = useState(packageVersion);
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [availableVersion, setAvailableVersion] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState("");
  const clickCount = useRef(0);
  const update = useRef<Update | null>(null);
  const mounted = useRef(false);
  const installing = useRef(false);

  function releaseUpdate() {
    const resource = update.current;
    update.current = null;
    if (resource) void resource.close().catch(() => {});
  }

  useEffect(() => {
    mounted.current = true;
    getVersion()
      .then(setVersion)
      .catch(() => {});
    return () => {
      mounted.current = false;
      if (!installing.current) releaseUpdate();
    };
  }, []);

  function handleVersionClick() {
    clickCount.current += 1;
    if (clickCount.current >= EASTER_CLICKS) {
      clickCount.current = 0;
      onEaster();
    }
  }

  async function handleCheck() {
    setStatus("checking");
    setFailure("");
    releaseUpdate();
    try {
      update.current = await check();
      if (!mounted.current) return releaseUpdate();
      setAvailableVersion(update.current?.version ?? "");
      setStatus(update.current ? "available" : "current");
    } catch (error) {
      setStatus("failed");
      setFailure(`检查更新失败：${errorMessage(error)}`);
    }
  }

  async function handleInstall() {
    if (!update.current || installing.current) return;
    installing.current = true;
    setStatus("downloading");
    setProgress(null);
    setFailure("");
    let total = 0;
    let received = 0;
    try {
      await update.current.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? 0;
        } else if (event.event === "Progress") {
          received += event.data.chunkLength;
          if (total > 0) setProgress(Math.min(100, Math.round((received / total) * 100)));
        } else if (event.event === "Finished") {
          setStatus("installing");
        }
      });
    } catch (error) {
      setStatus("failed");
      setFailure(`安装失败：${errorMessage(error)}`);
      return;
    } finally {
      installing.current = false;
      releaseUpdate();
    }
    setStatus("installed");
    try {
      await relaunch();
    } catch (error) {
      setFailure(`请手动重启 Z.Env：${errorMessage(error)}`);
    }
  }

  const busy = status === "checking" || status === "downloading" || status === "installing";
  return (
    <div className="preferences-row">
      <div className="preferences-text">
        <h3>应用更新</h3>
        <p>
          当前版本{" "}
          <button className="preferences-version" onClick={handleVersionClick}>
            {version}
          </button>
        </p>
        <p role="status">
          {status === "available" &&
            `发现新版本 ${availableVersion}。安装后将自动重启，请先保存工作。`}
          {status === "current" && "已是最新版本"}
          {status === "downloading" && `正在下载更新${progress === null ? "…" : ` ${progress}%`}`}
          {status === "installing" && "下载完成，正在安装…"}
          {status === "installed" && "更新已安装。"}
        </p>
        {failure && <p role="alert">{failure}</p>}
      </div>
      <div className="preferences-actions">
        <Button
          variant="outline"
          size="sm"
          onClick={handleCheck}
          disabled={busy || status === "installed"}
        >
          {busy && <LoaderCircle size={14} className="state-spinning" aria-hidden="true" />}
          {status === "checking" ? "检查中…" : "检查更新"}
        </Button>
        {status === "available" && (
          <Button size="sm" onClick={handleInstall}>
            <Download size={14} aria-hidden="true" />
            下载并安装
          </Button>
        )}
      </div>
    </div>
  );
}

function kindLabel(kind: string) {
  const label = OP_KINDS[kind];
  return typeof label === "string" ? label : kind;
}

function historyTime(seconds: number) {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? "时间未知" : dateFormat.format(date);
}

export function HistoryView() {
  return (
    <div className="view preferences-view">
      <WorkspaceHeader page="history" />
      <HistoryPanel />
    </div>
  );
}

function HistoryPanel() {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const generation = useRef(0);

  async function reload() {
    const request = ++generation.current;
    setLoading(true);
    setFailure("");
    try {
      const data = await historyList();
      if (generation.current === request) setEntries(data);
    } catch (error) {
      if (generation.current === request) setFailure(errorMessage(error));
    } finally {
      if (generation.current === request) setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  const term = query.trim().toLowerCase();
  const matches = (entries ?? []).filter(({ kind, detail }) =>
    [kind, kindLabel(kind), detail].some((field) => field.toLowerCase().includes(term)),
  );

  return (
    <Panel
      variant="flush"
      spacing="none"
      className="preferences-history"
      aria-labelledby="preferences-history-title"
    >
      <div className="preferences-head">
        <h2 id="preferences-history-title">
          <History size={17} aria-hidden="true" />
          最近操作
        </h2>
        <div className="preferences-actions">
          {!!entries?.length && (
            <SearchBinding
              scope="history"
              label="搜索历史"
              placeholder="搜索最近 200 条"
              value={query}
              change={(value) => {
                setQuery(value);
                setLimit(PAGE_SIZE);
              }}
              standaloneClass="preferences-search"
            />
          )}
          <Button variant="outline" size="sm" disabled={loading} onClick={reload}>
            <RefreshCw
              size={14}
              aria-hidden="true"
              className={loading ? "state-spinning" : undefined}
            />
            {failure ? "重试" : "刷新"}
          </Button>
        </div>
      </div>
      {failure && (
        <Notice tone="error">
          读取历史失败：{failure}
          {entries && "。下方保留上次读取的结果。"}
        </Notice>
      )}
      {loading && !entries && <StateBlock size="sm">正在读取操作历史…</StateBlock>}
      {entries?.length === 0 && (
        <StateBlock
          icon={History}
          detail="还没有管理动作记录。安装、接入或修复工具后，记录会显示在这里。"
        />
      )}
      {entries && entries.length > 0 && matches.length === 0 && (
        <StateBlock
          icon={Search}
          title="没有匹配的操作。"
          action={
            <Button size="sm" variant="outline" onClick={() => setQuery("")}>
              清空搜索
            </Button>
          }
        />
      )}
      {matches.length > 0 && (
        <ol aria-label="操作历史" aria-busy={loading}>
          {matches.slice(0, limit).map(({ time, kind, detail }, i) => (
            <li key={`${time}-${i}`}>
              <span>{kindLabel(kind)}</span>
              <span>{detail}</span>
              <time>{historyTime(time)}</time>
            </li>
          ))}
        </ol>
      )}
      <footer>
        <p>
          仅保存在本机 · <code>~/.zenv/history.jsonl</code>
        </p>
        {matches.length > 0 && (
          <span>
            已显示 {Math.min(limit, matches.length)} / {matches.length} 条
          </span>
        )}
        {matches.length > limit && (
          <Button variant="ghost" size="xs" onClick={() => setLimit(limit + PAGE_SIZE)}>
            显示更多
          </Button>
        )}
      </footer>
    </Panel>
  );
}

export default function SettingsView({
  onEaster,
  pane,
  onSelectPane,
}: {
  onEaster: () => void;
  pane?: SettingsPane;
  onSelectPane?: (pane: SettingsPane) => void;
}) {
  const { catalog, save } = useModules();
  const canConfigureModules = Boolean(catalog && save);
  const [localPane, setLocalPane] = useState<SettingsPane>("settings-modules");
  const selectPane = onSelectPane ?? setLocalPane;
  const showModules = canConfigureModules && (pane ?? localPane) === "settings-modules";
  return (
    <div className="view preferences-view">
      <WorkspaceHeader page="settings" />
      {canConfigureModules && (
        <WorkspaceChoices label="设置分类">
          <WorkspaceChoice
            label="功能模块"
            icon={<Layers />}
            selected={showModules}
            aria-controls="settings-modules"
            onClick={() => selectPane("settings-modules")}
          />
          <WorkspaceChoice
            label="通用"
            icon={<SlidersHorizontal />}
            selected={!showModules}
            aria-controls="settings-general"
            onClick={() => selectPane("settings-general")}
          />
        </WorkspaceChoices>
      )}
      {canConfigureModules && (
        <div id="settings-modules" hidden={!showModules}>
          <ModuleCenter />
        </div>
      )}
      <Panel
        id="settings-general"
        hidden={showModules}
        spacing="none"
        variant="flush"
        aria-labelledby="preferences-title"
      >
        <div className="preferences-head">
          <h2 id="preferences-title">
            <SlidersHorizontal size={17} aria-hidden="true" />
            通用
          </h2>
        </div>
        <StartupSetting />
        <UpdateSetting onEaster={onEaster} />
        {!showModules && catalog?.platform === "macos" && <UpdaterManifestReview />}
        <details className="preferences-about">
          <summary>
            关于 Z.Env
            <ChevronDown size={16} aria-hidden="true" />
          </summary>
          <p>Z.Env 使用 mise 管理运行时和项目环境。基于 Tauri 2、Rust 和 React 构建。</p>
          <div>
            {LINKS.map(({ label, url }) => (
              <a key={url} href={url} target="_blank" rel="noreferrer">
                {label}
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            ))}
          </div>
          <span>MIT 许可</span>
        </details>
      </Panel>
    </div>
  );
}
