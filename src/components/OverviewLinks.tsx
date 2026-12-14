import { useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Blocks,
  Boxes,
  ChevronRight,
  Download,
  FolderGit2,
  FolderOpen,
  History,
  Layers,
  LayoutGrid,
  Server,
  Container,
  FileText,
  Stethoscope,
  X,
  type LucideIcon,
} from "lucide-react";
import type { Navigate, Tab } from "../lib/nav";
import { useModules } from "../lib/modules";
import { projectName } from "../lib/recentProjects";
import { Button } from "./ui/button";
import { Panel } from "./ui/panel";

export interface ProjectActions {
  recent: string[];
  openProject: (path: string) => void;
  openAi: (path: string) => void;
  forgetProject: (path: string) => void;
}
interface Action {
  icon: LucideIcon;
  label: string;
  detail: string;
  tab: Tab;
  name?: string;
}

function Launchers({ onNavigate }: { onNavigate: Navigate }) {
  const { enabled } = useModules();
  const actions: Action[] = [];
  if (enabled.development) {
    actions.push(
      { icon: Download, label: "安装软件", detail: "浏览软件目录与安装来源", tab: "software" },
      { icon: ArrowLeftRight, label: "切换版本", detail: "管理本机运行时", tab: "managed" },
    );
  } else {
    actions.push({
      icon: FolderGit2,
      label: "项目配置",
      detail: "查看项目声明和依赖",
      tab: "projects",
    });
  }
  if (enabled.ai)
    actions.push({
      icon: Blocks,
      label: "配置 AI 工具",
      detail: "MCP、Skills 和提示词",
      tab: "ai",
    });
  if (enabled.development)
    actions.push({
      icon: Stethoscope,
      label: "环境体检",
      name: "检查环境健康状况",
      detail: "检查工具链与路径冲突",
      tab: "doctor",
    });
  if (enabled.containers && actions.length < 4)
    actions.push({
      icon: Boxes,
      label: "Docker 容器",
      detail: "查看容器、日志与资源",
      tab: "docker",
    });
  if (enabled.maintenance && actions.length < 4)
    actions.push({ icon: Server, label: "本地服务", detail: "管理服务运行状态", tab: "services" });
  if (actions.length < 3 && enabled.containers)
    actions.push({
      icon: Container,
      label: "容器运行时",
      detail: "查看引擎和上下文",
      tab: "containers",
    });
  if (actions.length < 3 && enabled.ai)
    actions.push({
      icon: FileText,
      label: "项目提示词",
      detail: "管理项目指令与规则",
      tab: "prompt",
    });
  return (
    <div className="home-launchers">
      {actions.map(({ icon: Icon, label, detail, tab, name }) => (
        <button
          key={tab}
          className="home-launch"
          aria-label={name ?? label}
          onClick={() => onNavigate(tab)}
        >
          <span className="launch-symbol">
            <Icon size={20} />
          </span>
          <strong>{label}</strong>
          <span>{detail}</span>
          <ChevronRight size={17} />
        </button>
      ))}
    </div>
  );
}

function RecentProjects({ recent, openProject, openAi, forgetProject }: ProjectActions) {
  const { enabled } = useModules();
  return (
    <div className="home-projects">
      {recent.map((path) => (
        <div key={path} className="home-project">
          <button className="home-project-path" onClick={() => openProject(path)} title={path}>
            <span className="launch-symbol">
              <FolderOpen size={20} />
            </span>
            <strong>{projectName(path)}</strong>
            <span>{path}</span>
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
}: {
  projects?: ProjectActions;
  onNavigate: Navigate;
  children: ReactNode;
}) {
  const { enabled } = useModules();
  const hasRecent = !!projects?.recent.length;
  const [selection, setSelection] = useState<"quick" | "recent" | "env">(
    hasRecent ? "recent" : "quick",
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
            <LayoutGrid size={19} />
            常用操作
          </button>
          {hasRecent && (
            <button aria-pressed={selected === "recent"} onClick={() => setSelection("recent")}>
              <History size={19} />
              最近项目
            </button>
          )}
          {enabled.development && (
            <button aria-pressed={selected === "env"} onClick={() => setSelection("env")}>
              <Layers size={19} />
              开发环境
            </button>
          )}
        </div>
        <button className="overview-link" onClick={() => onNavigate("history")}>
          操作历史
          <ArrowRight size={15} />
        </button>
      </div>
      {selected === "quick" && <Launchers onNavigate={onNavigate} />}
      {selected === "recent" && projects && <RecentProjects {...projects} />}
      {enabled.development && <div hidden={selected !== "env"}>{children}</div>}
    </Panel>
  );
}
