import { useEffect, useState, type MouseEvent } from "react";
import { FolderOpen, LayoutGrid, Search, type LucideIcon } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { quickJumpKey, type Navigate } from "../lib/nav";
import { errorMessage } from "../api";
import { Button } from "./ui/button";
import { WorkspaceSearchLauncher } from "./WorkspaceSearch";
import { Notice } from "./ui/notice";

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    function sync() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const current = new Date();
      setNow(current);
      timer = window.setTimeout(sync, 60000 - (current.getTime() % 60000));
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return (
    <time className="overview-clock" dateTime={now.toISOString()}>
      <strong>{now.toTimeString().slice(0, 5)}</strong>
      <span>
        {now.getMonth() + 1} 月 {now.getDate()} 日 <i aria-hidden="true" /> 星期
        {"日一二三四五六"[now.getDay()]}
      </span>
    </time>
  );
}

interface Props {
  preview: boolean;
  openProject?: (path: string) => void;
  onNavigate: Navigate;
  title?: string;
  icon?: LucideIcon;
  openSearch?: (event: MouseEvent<HTMLButtonElement>) => void;
}

export default function OverviewStart({
  preview,
  openProject,
  onNavigate,
  title = "环境概览",
  icon: Icon = LayoutGrid,
  openSearch,
}: Props) {
  const keyHint = quickJumpKey();
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  async function chooseProject() {
    if (preview || !openProject) return onNavigate("projects");
    setPicking(true);
    setError("");
    try {
      const path = await open({ directory: true, multiple: false, title: "选择项目目录" });
      if (path) openProject(path);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPicking(false);
    }
  }
  return (
    <div className="overview-start">
      <Clock />
      <h1 className="workspace-page-title">
        <Icon aria-hidden="true" size={22} />
        {title}
      </h1>
      <div className="start-actions">
        {openSearch && (
          <WorkspaceSearchLauncher>
            <button
              type="button"
              className="start-search"
              title={"快速跳转（" + keyHint + "）"}
              aria-label="快速跳转"
              aria-keyshortcuts="Control+K Meta+K"
              onClick={openSearch}
            >
              <Search size={20} aria-hidden="true" />
              <span aria-hidden="true">搜索</span>
              <kbd aria-hidden="true">{keyHint}</kbd>
            </button>
          </WorkspaceSearchLauncher>
        )}
        <Button onClick={chooseProject} disabled={picking}>
          <FolderOpen size={21} />
          打开项目
        </Button>
      </div>
      {error && (
        <Notice tone="error">
          选择目录失败，{error}{" "}
          <button className="link-btn" onClick={() => onNavigate("projects")}>
            浏览项目
          </button>
        </Notice>
      )}
    </div>
  );
}
