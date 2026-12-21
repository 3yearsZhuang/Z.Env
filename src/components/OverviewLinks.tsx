import { useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  Blocks,
  Boxes,
  ChevronRight,
  Download,
  FolderGit2,
  FolderOpen,
  History,
  Server,
  Container,
  FileText,
  Stethoscope,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Navigate, Tab } from "../lib/nav";
import { useModules } from "../lib/modules";
import { useSharedTransition } from "../lib/sharedTransition";
import { projectDirectory, projectName } from "../lib/recentProjects";
import { Button } from "./ui/button";
import { Panel } from "./ui/panel";
import FlipDeck from "./FlipDeck";

export interface ProjectActions {
  recent: string[];
  openProject: (path: string) => void;
  openAi: (path: string) => void;
  forgetProject: (path: string) => void;
}
interface Action {
  icon: LucideIcon;
  label: string;
  tab: Tab;
  name?: string;
}

function Launchers({ onNavigate }: { onNavigate: Navigate }) {
  const { enabled } = useModules();
  const shared = useSharedTransition();
  const actions: Action[] = [];
  if (enabled.development) {
    actions.push(
      { icon: Download, label: "安装软件", tab: "software" },
      { icon: ArrowLeftRight, label: "切换版本", tab: "managed" },
    );
  } else {
    actions.push({
      icon: FolderGit2,
      label: "项目配置",
      tab: "projects",
    });
  }
  if (enabled.ai)
    actions.push({
      icon: Blocks,
      label: "配置 AI 工具",
      tab: "ai",
    });
  if (enabled.development)
    actions.push({
      icon: Stethoscope,
      label: "环境体检",
      name: "检查环境健康状况",
      tab: "doctor",
    });
  if (enabled.containers && actions.length < 4)
    actions.push({
      icon: Boxes,
      label: "Docker 容器",
      tab: "docker",
    });
  if (enabled.maintenance && actions.length < 4)
    actions.push({ icon: Server, label: "本地服务", tab: "services" });
  if (actions.length < 3 && enabled.containers)
    actions.push({
      icon: Container,
      label: "容器运行时",
      tab: "containers",
    });
  if (actions.length < 3 && enabled.ai)
    actions.push({
      icon: FileText,
      label: "项目提示词",
      tab: "prompt",
    });
  return (
    <FlipDeck className="home-launchers" label="常用操作">
      {actions.map(({ icon: Icon, label, tab, name }) => (
        <button
          key={tab}
          className="home-launch"
          aria-label={name ?? label}
          onClick={(event) => {
            const source = event.currentTarget;
            // 共享元素转场：卡片原地顺时针转 90° 并放大，衔接目标页。
            if (shared) shared.run({ id: tab, source, commit: () => onNavigate(tab) });
            else onNavigate(tab);
          }}
        >
          <span className="launch-symbol">
            <Icon size={20} />
          </span>
          <strong>{label}</strong>
          <ChevronRight size={17} />
        </button>
      ))}
    </FlipDeck>
  );
}

function RecentProjects({ recent, openProject, openAi, forgetProject }: ProjectActions) {
  const { enabled } = useModules();
  return (
    <div className="home-projects">
      {recent.map((path) => (
        <div key={path} className="home-project">
          <button
            className="home-project-path"
            onClick={() => openProject(path)}
            title={path}
            aria-label={"打开 " + path}
          >
            <span className="launch-symbol">
              <FolderOpen size={20} />
            </span>
            <strong>{projectName(path)}</strong>
            <span className="home-project-directory">{projectDirectory(path) || path}</span>
          </button>
          {enabled.ai && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`打开 ${path} 的 AI 配置`}
              onClick={() => openAi(path)}
            >
              <Blocks size={15} />
              AI 配置
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            title="从最近项目移除"
            aria-label={`从最近项目移除 ${path}`}
            onClick={() => forgetProject(path)}
          >
            <X size={14} />
          </Button>
        </div>
      ))}
    </div>
  );
}

export default function OverviewLinks({
  projects,
  onNavigate,
  children,
  compact = false,
}: {
  projects?: ProjectActions;
  onNavigate: Navigate;
  children: ReactNode;
  compact?: boolean;
}) {
  const { enabled } = useModules();
  const hasRecent = !!projects?.recent.length;
  const [selection, setSelection] = useState<"quick" | "recent" | "env">(
    !compact && hasRecent ? "recent" : "quick",
  );
  const selected =
    (selection === "recent" && !hasRecent) || (selection === "env" && !enabled.development)
      ? "quick"
      : selection;
  return (
    <Panel variant="flush" spacing="none" className="overview-links" aria-label="工作台">
      <div className="links-header">
        <div role="group" aria-label="切换工作台内容">
          <button aria-pressed={selected === "quick"} onClick={() => setSelection("quick")}>
            常用操作
          </button>
          {hasRecent && (
            <button aria-pressed={selected === "recent"} onClick={() => setSelection("recent")}>
              最近项目
            </button>
          )}
          {enabled.development && (
            <button aria-pressed={selected === "env"} onClick={() => setSelection("env")}>
              开发环境
            </button>
          )}
        </div>
        <button
          className="overview-link"
          aria-label="操作历史"
          title="操作历史"
          onClick={() => onNavigate("history")}
        >
          <History size={16} />
          <span>操作历史</span>
        </button>
      </div>
      {selected === "quick" && <Launchers onNavigate={onNavigate} />}
      {selected === "recent" && projects && <RecentProjects {...projects} />}
      {enabled.development && <div hidden={selected !== "env"}>{children}</div>}
    </Panel>
  );
}
