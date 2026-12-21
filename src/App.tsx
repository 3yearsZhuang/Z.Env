import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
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
import { useClockCollapsed } from "./lib/clock";
import { clamp, motionEnabled } from "./lib/motion";
import { SharedTransitionProvider } from "./lib/sharedTransition";
import OverviewStart from "./components/OverviewStart";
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
  type ProjectRequest,
  type ProjectStage,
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
import "./components/motion.css";

const EnvironmentView = lazy(() => import("./components/EnvironmentView"));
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
  const [stack, setStack] = useState<Page[]>([]);
  const [swipe, setSwipe] = useState<number | null>(null);
  const swipeOrigin = useRef<{ x: number; width: number } | null>(null);
  const underlay = useRef<HTMLDivElement>(null);
  const [conflictCount, setConflictCount] = useState(0);
  const [aiPane, setAiPane] = useState<AiPane>("mcp");
  const [opsPane, setOpsPane] = useState<OpsPane>("services");
  const [settingsPane, setSettingsPane] = useState<SettingsPane>("settings-modules");
  const [toolRequest, setToolRequest] = useState<ToolRequest>();
  const [projectRequest, setProjectRequest] = useState<ProjectRequest>();
  const [projectStage, setProjectStage] = useState<ProjectStage>("environment");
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
      : tab === "projects"
        ? projectStage === "ai"
          ? "ai"
          : projectStage === "environment"
            ? "projects"
            : undefined
        : tab === "software" || tab === "env" || tab === "history"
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
  const clockCollapsed = useClockCollapsed();
  useLayoutEffect(() => {
    const dark = theme === "dark" || (theme === "auto" && systemDark);
    document.documentElement.classList.toggle("dark", dark);
    document.body.dataset.theme = dark ? "dark" : "light";
  }, [theme, systemDark]);
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [tab, toolRequest, aiPane, opsPane, projectStage]);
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
    if (target === "ai" || target === "mcp" || target === "skill" || target === "prompt") {
      if (target !== "ai") setAiPane(target);
      setProjectRequest({ stage: "ai" });
    }
    if (target === "services" || target === "docker" || target === "containers") setOpsPane(target);
    if (next === "settings")
      setSettingsPane(target === "settings-general" ? target : "settings-modules");
    if (next === "projects") setProjectsVisited(true);
    if (next === tab && contentRef.current) contentRef.current.scrollTop = 0;
    // 记录页面栈，供左边缘右滑的视差返回使用。
    if (next !== tab) setStack((prev) => [...prev.slice(-11), tab]);
    setTab(next);
    setDrawerOpen(false);
  };
  /** 视差侧滑返回：回到上一页，不重复入栈。 */
  const goBack = () => {
    setStack((prev) => {
      const last = prev[prev.length - 1];
      if (last) setTab(last);
      return prev.slice(0, -1);
    });
  };
  /** 左边缘起手：当前页 1:1 跟手移动，底层旧页以 0.3× 视差从暗变亮。 */
  const swipeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!stack.length || !motionEnabled()) return;
    const previous = stack[stack.length - 1];
    swipeOrigin.current = {
      x: event.clientX,
      width: event.currentTarget.parentElement?.clientWidth || window.innerWidth,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const layer = underlay.current;
    if (layer) {
      layer.replaceChildren();
      const mounted = document.querySelector<HTMLElement>(`[data-page-tab="${previous}"]`);
      if (mounted) {
        const clone = mounted.cloneNode(true) as HTMLElement;
        clone.hidden = false;
        clone.classList.add("swipe-underlay-page");
        layer.appendChild(clone);
      } else {
        const card = document.createElement("div");
        card.className = "swipe-underlay-card";
        card.textContent = pageTitle(previous);
        layer.appendChild(card);
      }
    }
    setSwipe(0);
  };
  const swipeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = swipeOrigin.current;
    if (!from) return;
    setSwipe(clamp(event.clientX - from.x, 0, from.width));
  };
  const swipeEnd = () => {
    const from = swipeOrigin.current;
    if (!from) return;
    swipeOrigin.current = null;
    const done = swipe !== null && swipe > from.width * 0.3;
    setSwipe(null);
    if (done) goBack();
  };
  const swipeProgress =
    swipe === null || !swipeOrigin.current
      ? 0
      : clamp(swipe / (swipeOrigin.current.width || 1), 0, 1);
  const openProject = (path: string) => {
    setProjectRequest({ path });
    navigate("projects");
  };
  const openAi = (path: string) => {
    if (!enabled.ai) return;
    setProjectRequest({ path, stage: "ai" });
    navigate("projects");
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
      <SharedTransitionProvider>
        <div
          className={`app${overview ? " overview" : ""}${illustrated ? " illustrated" : ""}${
            clockCollapsed ? " stage-collapsed" : ""
          }${swipe !== null ? " swipe-active" : ""}`}
          style={{ "--swipe-x": `${swipe ?? 0}px` } as CSSProperties}
        >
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
              openSearch={(event) => {
                opener.current = event.currentTarget;
                setSearchOpen(scopeKey ? "local" : "global");
              }}
            />
            {initialHistory && <div className="preview-note">浏览器预览 · 示例数据，仅供查看</div>}
            <div className="workspace-frame">
              {stack.length > 0 && (
                <div
                  className="swipe-edge"
                  aria-hidden="true"
                  onPointerDown={swipeStart}
                  onPointerMove={swipeMove}
                  onPointerUp={swipeEnd}
                  onPointerCancel={swipeEnd}
                />
              )}
              <div
                className="swipe-underlay"
                ref={underlay}
                hidden={swipe === null}
                style={{
                  transform: `translateX(${(swipeProgress - 1) * 30}%)`,
                  filter: `brightness(${0.35 + swipeProgress * 0.65})`,
                }}
              />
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
                data-shared-target={tab}
              >
                <div hidden={tab !== "dashboard"} data-page-tab="dashboard">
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
                  <div hidden={!toolsActive} data-page-tab={pageOf(toolRequest.pane)}>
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
                  <div hidden={tab !== "projects"} data-page-tab="projects">
                    <PageContent name="项目配置">
                      <ProjectsView
                        onNavigate={navigate}
                        active={tab === "projects"}
                        aiKind={aiPane}
                        onAiKindChange={setAiPane}
                        onStageChange={setProjectStage}
                        openRequest={projectRequest}
                        onOpened={recent.remember}
                      />
                    </PageContent>
                  </div>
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
      </SharedTransitionProvider>
    </TooltipProvider>
  );
}
