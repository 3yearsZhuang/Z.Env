import { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  Blocks,
  ArrowDown,
  ArrowUp,
  Container,
  Database,
  FileText,
  BookOpen,
  History,
  Layers,
  Network,
  Boxes,
  Camera,
  CornerDownLeft,
  FileSliders,
  FolderGit2,
  LayoutDashboard,
  Monitor,
  Moon,
  PackageOpen,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Server,
  Settings2,
  Stethoscope,
  Sun,
  Terminal,
  Variable,
  type LucideIcon,
} from "lucide-react";
import { projectName } from "../lib/recentProjects";
import { pageOf, type Navigate, type Tab, type Page } from "../lib/nav";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export type Theme = "auto" | "light" | "dark";
export const themes = [
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
  { id: "auto", label: "跟随系统", icon: Monitor },
] as const;

import { useModules, visible, opsTitle, type Selection } from "../lib/modules";
interface Destination {
  tab: Tab;
  label: string;
  icon: LucideIcon;
  keywords: string;
}

const groups = [
  {
    title: "",
    items: [
      {
        tab: "dashboard",
        label: "环境概览",
        icon: LayoutDashboard,
        keywords: "首页 系统概览 cpu 内存 磁盘 网络 资源 设备 home 最近项目",
      },
    ],
  },
  {
    title: "本机环境",
    items: [
      {
        tab: "software",
        label: "软件安装",
        icon: AppWindow,
        keywords: "安装软件 下载 安装渠道 软件列表 软件包 brew winget apt pacman install",
      },
      {
        tab: "runtime",
        label: "运行时版本",
        icon: Boxes,
        keywords: "安装实例 本机工具 版本管理 tools mise runtime",
      },
      {
        tab: "env",
        label: "环境变量",
        icon: Variable,
        keywords: "全局变量 进程 变量冲突 env PATH",
      },
      {
        tab: "preset",
        label: "预设与快照",
        icon: FileSliders,
        keywords: "环境预设 模板 导入 preset 整机搭建",
      },
    ],
  },
  {
    title: "项目与 AI",
    items: [
      {
        tab: "projects",
        label: "项目配置",
        icon: FolderGit2,
        keywords: "打开项目 配置项目 发现 目录 编辑 绑定 mise.toml projects",
      },
      { tab: "ai", label: "AI 工作区", icon: Blocks, keywords: "智能助手 codex claude gemini" },
    ],
  },
  {
    title: "系统维护",
    items: [
      {
        tab: "doctor",
        label: "环境体检",
        icon: Stethoscope,
        keywords: "诊断 检查 健康 修复 shell doctor",
      },
      { tab: "ops", label: "服务与容器", icon: Server, keywords: "管理 运维" },
      { tab: "caches", label: "缓存清理", icon: Database, keywords: "空间 占用 cache 清理缓存" },
      { tab: "history", label: "操作历史", icon: History, keywords: "记录 日志 history" },
    ],
  },
] as const satisfies readonly { title: string; items: readonly (Destination & { tab: Page })[] }[];

const settings: Destination = {
  tab: "settings",
  label: "设置",
  icon: Settings2,
  keywords: "功能模块 模块管理 modules 更新 开机 自启 偏好 关于 settings",
};
const pages: Destination[] = [...groups.flatMap((group) => [...group.items]), settings];
export function pageTitle(page: Page) {
  return pages.find((item) => item.tab === page)!.label;
}
const details: Destination[] = [
  { tab: "node", label: "Node.js 实例", icon: Terminal, keywords: "nodejs npm nvm" },
  { tab: "python", label: "Python 实例", icon: PackageOpen, keywords: "uv pyenv python3" },
  {
    tab: "managed",
    label: "切换与接管",
    icon: Layers,
    keywords: "其他运行时 版本管理 切换版本 切换运行时 接管 全局默认 mise",
  },
  {
    tab: "snapshot",
    label: "整机快照",
    icon: Camera,
    keywords: "迁移 备份 导出快照 恢复快照 snapshot",
  },
  { tab: "mcp", label: "MCP 服务", icon: Network, keywords: "servers codex claude gemini" },
  { tab: "skill", label: "Skills", icon: BookOpen, keywords: "技能 codex claude gemini" },
  {
    tab: "prompt",
    label: "提示词",
    icon: FileText,
    keywords: "指令 agents.md prompt codex claude gemini",
  },
  {
    tab: "services",
    label: "本地服务",
    icon: Server,
    keywords: "启动 重启 停止 service brew systemd",
  },
  {
    tab: "docker",
    label: "Docker 容器",
    icon: Boxes,
    keywords: "compose 容器列表 端口 日志 logs stats 资源 启动 停止 重启",
  },
  {
    tab: "containers",
    label: "容器运行时",
    icon: Container,
    keywords: "docker context podman colima orbstack 容器切换",
  },
];
const destinations = [...pages, ...details];
const shortcuts = pages.filter(({ tab }) =>
  ["software", "runtime", "projects", "ai", "doctor", "caches"].includes(tab),
);
function groupName(tab: Tab, enabled: Selection) {
  if (tab === "projects" && !enabled.ai) return "项目";
  const page = pageOf(tab);
  if (page !== tab) return page === "ops" ? opsTitle(enabled) : pageTitle(page);
  return groups.find((group) => group.items.some((item) => item.tab === tab))?.title ?? "";
}

interface NavigationProps {
  current: Page;
  conflictCount: number;
  navigate: Navigate;
  collapsed: boolean;
  toggle: () => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  openSearch: () => void;
}

export function Navigation({
  current,
  conflictCount,
  navigate,
  collapsed,
  toggle,
  theme,
  setTheme,
  openSearch,
}: NavigationProps) {
  const { enabled } = useModules();
  const keyHint = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K";
  const currentTheme = themes.find((t) => t.id === theme)!;
  const link = ({ tab, label: base, icon: Icon }: Destination) => {
    const label = tab === "ops" ? opsTitle(enabled) : base;
    const active = current === tab;
    const button = (
      <button
        key={label}
        className="nav-item"
        onClick={() => navigate(tab)}
        aria-label={label}
        aria-current={active ? "page" : undefined}
      >
        <Icon size={17} />
        {!collapsed && <span>{label}</span>}
        {tab === "env" && conflictCount > 0 && (
          <span
            className="nav-conflicts"
            title={conflictCount + " 个环境变量冲突"}
            aria-label={conflictCount + " 个环境变量冲突"}
          >
            {conflictCount}
          </span>
        )}
      </button>
    );
    return collapsed ? (
      <Tooltip key={label}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={8}>
          {label}
        </TooltipContent>
      </Tooltip>
    ) : (
      button
    );
  };
  return (
    <>
      <div className="brand">
        {!collapsed && (
          <>
            <img
              className="zenv-icon"
              src="/zenv-icon.png"
              alt=""
              width={34}
              height={34}
              draggable={false}
            />
            <strong>Z.Env</strong>
          </>
        )}
        <button
          className="nav-toggle"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "展开导航" : "收起导航"}
          title={collapsed ? "展开导航" : "收起导航"}
        >
          {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
        </button>
      </div>
      <button
        className="nav-search"
        aria-label="快速跳转"
        title={`快速跳转（${keyHint}）`}
        onClick={openSearch}
      >
        <Search size={16} />
        {!collapsed && (
          <>
            <span>快速跳转</span>
            <kbd>{keyHint}</kbd>
          </>
        )}
      </button>
      <nav className="navigation-groups" aria-label="主导航">
        {groups
          .map((group) => ({
            ...group,
            title: group.title === "项目与 AI" && !enabled.ai ? "项目" : group.title,
            items: group.items.filter((item) => visible(item.tab, enabled)),
          }))
          .filter((group) => group.items.length)
          .map((group) => (
            <div key={group.title} role="group" aria-label={group.title || "概览"}>
              {!collapsed && group.title && <p>{group.title}</p>}
              {group.items.map(link)}
            </div>
          ))}
      </nav>
      <div className="sidebar-footer">
        {link(settings)}
        {collapsed ? (
          <button
            className="nav-item"
            title={`当前主题：${currentTheme.label}`}
            aria-label={`切换主题，当前为${currentTheme.label}`}
            onClick={() => setTheme(themes[(themes.indexOf(currentTheme) + 1) % themes.length].id)}
          >
            <currentTheme.icon size={17} />
          </button>
        ) : (
          <div className="theme-choices" role="group" aria-label="外观">
            {themes.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                aria-pressed={theme === id}
                aria-label={label}
                title={label}
                onClick={() => setTheme(id)}
              >
                <Icon size={15} />
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

type JumpResult = Destination & { project?: string; search?: string };

export function QuickJump({
  navigate,
  openProject,
  recent,
  close,
  restoreFocus,
}: {
  navigate: (target: Tab, search?: string) => void;
  openProject: (path: string) => void;
  recent: string[];
  close: () => void;
  restoreFocus: (event: Event) => void;
}) {
  const { enabled } = useModules();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const term = query.trim().toLowerCase();
  const words = term.split(/\s+/);
  function priority(item: Destination) {
    const label = item.label.toLowerCase();
    if (label === term) return 0;
    if (label.startsWith(term)) return 1;
    if (label.includes(term)) return pageOf(item.tab) === item.tab ? 3 : 2;
    return 4;
  }
  const projects: JumpResult[] = recent.map((project) => ({
    tab: "projects",
    label: projectName(project),
    icon: FolderGit2,
    keywords: "最近项目 " + project,
    project,
  }));
  const available = destinations
    .filter((item) => visible(item.tab, enabled))
    .map((item) => {
      if (item.tab === "ops") return { ...item, label: opsTitle(enabled) };
      if (item.tab === "dashboard" && !enabled.maintenance)
        return { ...item, keywords: "首页 系统概览 home 最近项目" };
      return item;
    });
  const matches: JumpResult[] = term
    ? [...available, ...projects]
        .filter((item) =>
          words.every((word) =>
            [item.label, item.keywords, groupName(item.tab, enabled)].some((field) =>
              field.toLowerCase().includes(word),
            ),
          ),
        )
        .sort((a, b) => priority(a) - priority(b))
    : [...projects, ...shortcuts.filter((item) => visible(item.tab, enabled))];
  // 只把工具名带入目录，不触发任何安装操作。
  const tool = query
    .trim()
    .match(/^(?:安装\s*|install\s+)(.+)$/i)?.[1]
    ?.trim();
  if (enabled.development && tool && !["软件", "渠道", "实例"].includes(tool)) {
    matches.unshift({
      tab: "software",
      label: `查找软件「${tool}」`,
      icon: Search,
      keywords: "",
      search: tool,
    });
  }
  const active = matches[index];
  const choose = (item: JumpResult) => {
    close();
    if (item.project) openProject(item.project);
    else navigate(item.tab, item.search);
  };

  useEffect(() => {
    listRef.current?.children[index]?.scrollIntoView?.({ block: "nearest" });
  }, [index, query]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        showClose={false}
        className="jump-dialog"
        aria-describedby={undefined}
        onCloseAutoFocus={restoreFocus}
      >
        <DialogTitle className="visually-hidden">快速跳转</DialogTitle>
        <div className="jump-search">
          <Search size={18} />
          <input
            role="combobox"
            aria-label="搜索页面和工具"
            placeholder="搜索功能、最近项目，或输入「安装 Python」"
            aria-expanded="true"
            aria-controls="jump-list"
            aria-autocomplete="list"
            aria-activedescendant={active ? `jump-${index}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || !matches.length) return;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setIndex(
                  (index + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length,
                );
              }
              if (event.key === "Enter" && active) {
                event.preventDefault();
                choose(active);
              }
            }}
          />
          <button onClick={close} aria-label="关闭快速跳转">
            <kbd>Esc</kbd>
          </button>
        </div>
        <div role="listbox" id="jump-list" aria-label="可跳转位置" ref={listRef}>
          {matches.map((item, i) => (
            <button
              role="option"
              tabIndex={-1}
              aria-selected={index === i}
              id={`jump-${i}`}
              key={item.project ?? item.label}
              title={item.project ?? item.label}
              onClick={() => choose(item)}
              onPointerMove={() => setIndex(i)}
            >
              <item.icon size={16} />
              <span className="jump-label">{item.label}</span>
              <span className="jump-group">
                {item.project ?? (item.search ? "软件安装" : groupName(item.tab, enabled))}
              </span>
              {index === i && <CornerDownLeft size={14} />}
            </button>
          ))}
        </div>
        {!matches.length && <p role="status">没有匹配的页面或工具</p>}
        <div className="jump-hints">
          <ArrowUp size={13} />
          <ArrowDown size={13} />
          选择 <CornerDownLeft size={13} />
          打开
        </div>
      </DialogContent>
    </Dialog>
  );
}
