import { useEffect, useState } from "react";
import { FolderOpen, Search } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import type { Navigate } from "../lib/nav";
import { errorMessage } from "../api";
import { Button } from "./ui/button";
import { Notice } from "./ui/notice";

function Clock({ active }: { active: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!active) return;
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
  }, [active]);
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
  active: boolean;
  preview: boolean;
  openProject?: (path: string) => void;
  onNavigate: Navigate;
  openSearch?: () => void;
}

export default function OverviewStart({
  active,
  preview,
  openProject,
  onNavigate,
  openSearch,
}: Props) {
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
      <Clock active={active} />
      <div className="start-actions">
        <Button onClick={chooseProject} disabled={picking}>
          <FolderOpen size={21} />
          打开项目
        </Button>
        {openSearch && (
          <button
            className="start-search"
            title="快速跳转"
            aria-label="快速跳转"
            onClick={openSearch}
          >
            <Search size={21} />
          </button>
        )}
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
