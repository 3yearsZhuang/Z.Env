import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LoaderCircle, Menu, Search } from "lucide-react";
import { Navigation, QuickJump, pageTitle, type Theme } from "./components/Navigation";
import type { Sample } from "./lib/resourceHistory";
import { useRecentProjects } from "./lib/recentProjects";
import Dashboard from "./components/Dashboard";
import OverviewNav from "./components/OverviewNav";
import TaskPanel from "./components/TaskPanel";
import { Dialog, DialogContent, DialogTitle } from "./components/ui/dialog";
import { TooltipProvider } from "./components/ui/tooltip";
import { initLogger, logInfo } from "./logger";
import {
  isToolPane,
  pageOf,
  type Tab,
  type Page,
  type ToolRequest,
  type AiPane,
  type OpsPane,
} from "./lib/nav";
import { useModules, visible, opsTitle } from "./lib/modules";
import "./App.css";

const EnvironmentView = lazy(() => import("./components/EnvironmentView"));
const AiWorkspace = lazy(() => import("./components/AiWorkspace"));
const ProjectsView = lazy(() => import("./components/ProjectsView"));
const SettingsView = lazy(() => import("./components/SettingsView"));
const ServicesCachesView = lazy(() => import("./components/ServicesCachesView"));
const HistoryView = lazy(() =>
  import("./components/SettingsView").then((mod) => ({ default: mod.HistoryView })),
);
const EasterEgg = lazy(() => import("./components/EasterEgg"));

function PageContent({ name, children }: { name: string; children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="workspace-loading" role="status">
          <LoaderCircle size={20} className="workspace-spinner" aria-hidden="true" />
          正在加载{name}…
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

export default function App({ initialHistory }: { initialHistory?: Sample[] }) {
  const { enabled } = useModules();
  const [tab, setTab] = useState<Page>("dashboard");
  const [aiProject, setAiProject] = useState("");
  const [conflictCount, setConflictCount] = useState(0);
  const [aiPane, setAiPane] = useState<AiPane>("mcp");
  const [opsPane, setOpsPane] = useState<OpsPane>("services");
  const [toolRequest, setToolRequest] = useState<ToolRequest>();
  const [projectRequest, setProjectRequest] = useState<{ path: string }>();
  const recent = useRecentProjects(!!initialHistory);
  const [projectsVisited, setProjectsVisited] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("zenv-theme");
    return saved === "light" || saved === "dark" ? saved : "auto";
  });
  const [desktopCollapsed, setDesktopCollapsed] = useState(
    () => localStorage.getItem("zenv-sidebar-collapsed") === "1",
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [illustrated, setIllustrated] = useState(
    () => localStorage.getItem("zenv-artwork") !== "off",
  );
  const overview = tab === "dashboard";
  const [searchOpen, setSearchOpen] = useState(false);
  const [easter, setEaster] = useState(false);
  const narrow = useMedia("(max-width: 900px), (max-height: 635px)");
  const mobile = useMedia("(max-width: 720px)");
  const systemDark = useMedia("(prefers-color-scheme: dark)");
  const currentPage = tab === "ops" ? opsTitle(enabled) : pageTitle(tab);
  const chosenOps = visible(opsPane, enabled)
    ? opsPane
    : enabled.maintenance
      ? "services"
      : "docker";
  useEffect(() => {
    if (!enabled.development) {
      setToolRequest(undefined);
      setConflictCount(0);
    }
    if (!visible(tab, enabled)) setTab("dashboard");
  }, [enabled, tab]);
  const toolsActive = isToolPane(tab);
  const rememberOpener = () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    // 抽屉内打开搜索、或目标页已经聚焦具体工具时，避免将焦点拉回导航。
    if (document.querySelector('[role="dialog"]')) return;
    if (opener.current?.isConnected && opener.current !== document.body) {
      opener.current.focus({ preventScroll: true });
    } else if (document.activeElement === document.body) {
      contentRef.current?.focus({ preventScroll: true });
    }
  };

  useEffect(() => {
    initLogger();
  }, []);
  useEffect(() => {
    if (easter) logInfo("打开了彩蛋面板");
  }, [easter]);
  useLayoutEffect(() => {
    const dark = theme === "dark" || (theme === "auto" && systemDark);
    document.documentElement.classList.toggle("dark", dark);
    document.body.dataset.theme = dark ? "dark" : "light";
  }, [theme, systemDark]);
  useEffect(() => {
    setDrawerOpen(false);
  }, [mobile, narrow]);
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [tab, toolRequest, aiPane, opsPane]);
  useEffect(() => {
    function jump(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k" ||
        event.isComposing ||
        event.defaultPrevented ||
        event.altKey ||
        event.shiftKey
      )
        return;
      if (document.querySelector('[role="dialog"],[role="alertdialog"],[aria-modal="true"]'))
        return;
      event.preventDefault();
      rememberOpener();
      setSearchOpen(true);
    }
    window.addEventListener("keydown", jump);
    return () => window.removeEventListener("keydown", jump);
  }, []);

  const navigate = (target: Tab, search?: string) => {
    if (!visible(target, enabled)) return;
    opener.current = null;
    const next = pageOf(target);
    if (isToolPane(target))
      setToolRequest((prev) => ({ pane: target, id: (prev?.id ?? 0) + 1, search }));
    if (target === "mcp" || target === "skill" || target === "prompt") setAiPane(target);
    if (target === "services" || target === "docker" || target === "containers") setOpsPane(target);
    if (next === "projects") setProjectsVisited(true);
    if (next === tab && contentRef.current) contentRef.current.scrollTop = 0;
    setTab(next);
    setDrawerOpen(false);
  };
  const openProject = (path: string) => {
    setProjectRequest({ path });
    navigate("projects");
  };
  const openAi = (path: string) => {
    setAiProject(path);
    navigate("ai");
  };
  const navigationProps = {
    current: tab,
    conflictCount,
    navigate,
    setTheme: (mode: Theme) => {
      localStorage.setItem("zenv-theme", mode);
      setTheme(mode);
    },
    theme,
    openSearch: () => {
      if (!drawerOpen) rememberOpener();
      setDrawerOpen(false);
      setSearchOpen(true);
    },
  };
  const collapsed = narrow || desktopCollapsed;
  const toggle = () => {
    if (narrow) {
      rememberOpener();
      setDrawerOpen(true);
      return;
    }
    localStorage.setItem("zenv-sidebar-collapsed", desktopCollapsed ? "0" : "1");
    setDesktopCollapsed(!desktopCollapsed);
  };

  return (
    <TooltipProvider delayDuration={350}>
      <div className={`app${overview ? " overview" : ""}${illustrated ? " illustrated" : ""}`}>
        <a className="workspace-skip-link" href="#workspace-content">
          跳到主要内容
        </a>
        {!mobile && !overview && (
          <aside className={`sidebar${collapsed ? " collapsed" : ""}`}>
            <Navigation {...navigationProps} collapsed={collapsed} toggle={toggle} />
          </aside>
        )}
        {drawerOpen && (
          <Dialog open onOpenChange={setDrawerOpen}>
            <DialogContent
              className="sidebar nav-drawer"
              onCloseAutoFocus={restoreFocus}
              showClose={false}
              aria-describedby={undefined}
            >
              <DialogTitle className="visually-hidden">导航</DialogTitle>
              <Navigation
                {...navigationProps}
                collapsed={false}
                toggle={() => setDrawerOpen(false)}
              />
            </DialogContent>
          </Dialog>
        )}
        <main className="workspace">
          {overview && (
            <OverviewNav
              navigate={navigate}
              theme={theme}
              setTheme={navigationProps.setTheme}
              illustrated={illustrated}
              setIllustrated={(on) => {
                localStorage.setItem("zenv-artwork", on ? "on" : "off");
                setIllustrated(on);
              }}
              openMenu={() => {
                rememberOpener();
                setDrawerOpen(true);
              }}
            />
          )}
          {mobile && !overview && (
            <div className="mobile-bar">
              <button aria-label="打开导航" onClick={toggle}>
                <Menu size={19} />
              </button>
              <img className="zenv-icon" src="/zenv-icon.png" alt="" width={26} height={26} />
              Z.Env
              <button aria-label="快速跳转" onClick={navigationProps.openSearch}>
                <Search size={18} />
              </button>
            </div>
          )}
          {initialHistory && <div className="preview-note">浏览器预览 · 示例数据，仅供查看</div>}
          <div
            id="workspace-content"
            ref={contentRef}
            className="content"
            tabIndex={-1}
            aria-label={currentPage}
          >
            <div hidden={tab !== "dashboard"}>
              <Dashboard
                onNavigate={navigate}
                openSearch={navigationProps.openSearch}
                active={tab === "dashboard"}
                initialHistory={initialHistory}
                projects={{
                  recent: recent.paths,
                  forgetProject: recent.forget,
                  openProject,
                  openAi,
                }}
              />
            </div>
            {enabled.development && toolRequest && (
              <div hidden={!toolsActive}>
                <PageContent name={pageTitle(pageOf(toolRequest.pane))}>
                  <EnvironmentView
                    onNavigate={navigate}
                    active={toolsActive}
                    onConflictCount={setConflictCount}
                    toolRequest={toolRequest}
                  />
                </PageContent>
              </div>
            )}
            {projectsVisited && (
              <div hidden={tab !== "projects"}>
                <PageContent name="项目配置">
                  <ProjectsView
                    onNavigate={navigate}
                    active={tab === "projects"}
                    openAi={enabled.ai ? openAi : undefined}
                    openRequest={projectRequest}
                    onOpened={recent.remember}
                  />
                </PageContent>
              </div>
            )}
            {enabled.ai && tab === "ai" && (
              <PageContent name="AI 工作区">
                <AiWorkspace
                  project={aiProject}
                  kind={aiPane}
                  setKind={setAiPane}
                  selectProject={setAiProject}
                  openProject={openProject}
                  onOpened={recent.remember}
                  preview={!!initialHistory}
                />
              </PageContent>
            )}
            {visible(tab, enabled) && (tab === "ops" || tab === "caches") && (
              <PageContent name={pageTitle(tab)}>
                <ServicesCachesView
                  section={tab === "caches" ? "caches" : chosenOps}
                  selectSection={(pane) => {
                    if (visible(pane, enabled)) setOpsPane(pane);
                  }}
                />
              </PageContent>
            )}
            {tab === "history" && (
              <PageContent name="操作历史">
                <HistoryView />
              </PageContent>
            )}
            {tab === "settings" && (
              <PageContent name="设置">
                <SettingsView onEaster={() => setEaster(true)} />
              </PageContent>
            )}
          </div>
          <TaskPanel />
        </main>
        {searchOpen && (
          <QuickJump
            navigate={navigate}
            openProject={openProject}
            recent={recent.paths}
            close={() => setSearchOpen(false)}
            restoreFocus={restoreFocus}
          />
        )}
        {easter && (
          <Suspense fallback={null}>
            <EasterEgg onClose={() => setEaster(false)} />
          </Suspense>
        )}
      </div>
    </TooltipProvider>
  );
}
