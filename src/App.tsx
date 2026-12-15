import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LoaderCircle } from "lucide-react";
import {
  Navigation,
  QuickJump,
  pageDestination,
  pageTitle,
  type Theme,
} from "./components/Navigation";
import type { Sample } from "./lib/resourceHistory";
import { useRecentProjects } from "./lib/recentProjects";
import Dashboard from "./components/Dashboard";
import OverviewNav from "./components/OverviewNav";
import { useAppearance } from "./lib/appearance";
import OverviewStart from "./components/OverviewStart";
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
  type SettingsPane,
} from "./lib/nav";
import { useModules, visible, opsTitle } from "./lib/modules";
import {
  WorkspaceSearchProvider,
  useWorkspaceSearch,
  type ScopeKey,
} from "./components/WorkspaceSearch";
import "./App.css";
import "./components/WorkspaceHierarchy.css";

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

export default function App(props: { initialHistory?: Sample[] }) {
  return (
    <WorkspaceSearchProvider>
      <AppShell {...props} />
    </WorkspaceSearchProvider>
  );
}

function AppShell({ initialHistory }: { initialHistory?: Sample[] }) {
  const { enabled } = useModules();
  const [tab, setTab] = useState<Page>("dashboard");
  const [aiProject, setAiProject] = useState("");
  const [conflictCount, setConflictCount] = useState(0);
  const [aiPane, setAiPane] = useState<AiPane>("mcp");
  const [opsPane, setOpsPane] = useState<OpsPane>("services");
  const [settingsPane, setSettingsPane] = useState<SettingsPane>("settings-modules");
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [illustrated, setIllustrated] = useState(
    () => localStorage.getItem("zenv-artwork") !== "off",
  );
  const overview = tab === "dashboard";
  const [searchOpen, setSearchOpen] = useState<"global" | "local">();
  const [easter, setEaster] = useState(false);
  const systemDark = useMedia("(prefers-color-scheme: dark)");
  const currentPage = tab === "ops" ? opsTitle(enabled) : pageTitle(tab);
  const chosenOps = visible(opsPane, enabled)
    ? opsPane
    : enabled.maintenance
      ? "services"
      : "docker";
  const search = useWorkspaceSearch();
  const scopeKey: ScopeKey | undefined = search?.modalHost
    ? "logs"
    : tab === "ops"
      ? chosenOps === "services"
        ? "services"
        : chosenOps === "docker"
          ? "docker"
          : undefined
      : tab === "software" ||
          tab === "projects" ||
          tab === "env" ||
          tab === "ai" ||
          tab === "history"
        ? tab
        : undefined;
  const scope = (scopeKey && search?.scopes[scopeKey]) || undefined;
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
    // 如果另一个弹窗还开着，只恢复到该弹窗内的入口。
    const dialog = document.querySelector('[role="dialog"]');
    if (dialog && !dialog.contains(opener.current)) return;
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
  const appearance = useAppearance(theme === "dark" || (theme === "auto" && systemDark));
  useLayoutEffect(() => {
    const dark = theme === "dark" || (theme === "auto" && systemDark);
    document.documentElement.classList.toggle("dark", dark);
    document.body.dataset.theme = dark ? "dark" : "light";
  }, [theme, systemDark]);
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [tab, toolRequest, aiPane, opsPane]);
  useEffect(() => {
    function jump(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.repeat ||
        event.isComposing ||
        event.defaultPrevented ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const key = event.key.toLowerCase();
      if (key !== "k" && key !== "b") return;
      if (
        key === "b" &&
        event.target instanceof Element &&
        event.target.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      const modal = document.querySelector(
        '[role="dialog"],[role="alertdialog"],[aria-modal="true"]',
      );
      if (modal) {
        // 只允许同一个快捷键收回导航；不穿透项目、安装或确认弹窗。
        if (key === "b" && modal.classList.contains("nav-drawer")) {
          event.preventDefault();
          setDrawerOpen(false);
        }
        const modalSearch = modal.querySelector<HTMLButtonElement>(
          ".modal-search-host .start-search",
        );
        if (key === "k" && modalSearch) {
          event.preventDefault();
          modalSearch.click();
        }
        return;
      }
      event.preventDefault();
      rememberOpener();
      if (key === "b") setDrawerOpen(true);
      else setSearchOpen("global");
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
    if (next === "settings")
      setSettingsPane(target === "settings-general" ? target : "settings-modules");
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
  };
  return (
    <TooltipProvider delayDuration={350}>
      <div className={`app${overview ? " overview" : ""}${illustrated ? " illustrated" : ""}`}>
        <a className="workspace-skip-link" href="#workspace-content">
          跳到主要内容
        </a>
        {drawerOpen && (
          <Dialog open onOpenChange={setDrawerOpen}>
            <DialogContent
              className="sidebar nav-drawer"
              onCloseAutoFocus={restoreFocus}
              showClose={false}
              aria-describedby={undefined}
            >
              <DialogTitle className="visually-hidden">导航</DialogTitle>
              <Navigation {...navigationProps} close={() => setDrawerOpen(false)} />
            </DialogContent>
          </Dialog>
        )}
        <main className="workspace">
          <OverviewNav
            current={tab === "ops" ? chosenOps : tab}
            navigate={navigate}
            theme={theme}
            appearance={appearance}
            setTheme={navigationProps.setTheme}
            illustrated={illustrated}
            setIllustrated={(on) => {
              localStorage.setItem("zenv-artwork", on ? "on" : "off");
              setIllustrated(on);
            }}
            menuOpen={drawerOpen}
            openMenu={(trigger) => {
              opener.current = trigger;
              setDrawerOpen(true);
            }}
          />
          {initialHistory && <div className="preview-note">浏览器预览 · 示例数据，仅供查看</div>}
          <div className="workspace-frame">
            <OverviewStart
              onNavigate={navigate}
              title={currentPage}
              icon={pageDestination(tab).icon}
              openSearch={(event) => {
                opener.current = event.currentTarget;
                setSearchOpen(scopeKey ? "local" : "global");
              }}
              preview={!!initialHistory}
              openProject={openProject}
            />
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
                  active={overview}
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
                  <SettingsView
                    onEaster={() => setEaster(true)}
                    pane={settingsPane}
                    onSelectPane={setSettingsPane}
                  />
                </PageContent>
              )}
            </div>
          </div>
          <TaskPanel />
        </main>
        {searchOpen && (
          <QuickJump
            navigate={navigate}
            openProject={openProject}
            recent={recent.paths}
            close={() => setSearchOpen(undefined)}
            scope={scope}
            localFirst={searchOpen === "local"}
            localOnly={scopeKey === "logs"}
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
