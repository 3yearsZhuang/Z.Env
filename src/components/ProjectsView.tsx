import ProjectRecipeDraft from "./ProjectRecipeDraft";
import ProjectResourcePlanner from "./ProjectResourcePlanner";
import ProjectWorktreeLink from "./ProjectWorktreeLink";
import ProjectDraftReview from "./ProjectDraftReview";
import { SearchBinding } from "./WorkspaceSearch";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  BookmarkPlus,
  Blocks,
  Check,
  Download,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  FileCode2,
  Folder,
  Link2,
  FolderOpen,
  Layers,
  LoaderCircle,
  RefreshCw,
  Search,
  Save,
  ScanLine,
  SquareTerminal,
  X,
} from "lucide-react";
import {
  bindProjectPath,
  detectToolSources,
  stableBinPath,
  discoverProjects,
  errorMessage,
  type ToolSource,
  type DiscoveredProject,
  type PresetFile,
} from "../api";
import { presetToToml, toolsOf } from "../lib/preset";
import type { AiPane, Navigate, ProjectRequest, ProjectStage } from "../lib/nav";
import { clientLabels, type Client } from "../api/aiWorkspace";
import { exportPresetFile } from "../lib/presetFileIO";
import { useProjectEditor } from "../lib/useProjectEditor";
import ProjectReadiness from "./ProjectReadiness";
import ProjectLaunch from "./ProjectLaunch";
import ProjectSession, { SessionSwitcher, useProjectSessions } from "./ProjectSession";
import { useModules } from "../lib/modules";
import { projectDirectory, sameProjectDirectory } from "../lib/recentProjects";
import { useUserPresets } from "../lib/useUserPresets";
import PresetLibrary, { type PresetChoice } from "./PresetLibrary";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import "./ui/sheet.css";
import "./ProjectsView.css";
import { StateBlock } from "./ui/state-block";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { WorkspaceHeader } from "./Navigation";
import { Badge } from "./ui/badge";
import { Notice } from "./ui/notice";
import { WorkspaceChoice, WorkspaceChoices } from "./ui/workspace-choices";

// CodeMirror 与 TOML 语言包只在首次载入项目后拉取。
const AiWorkspace = lazy(() => import("./AiWorkspace"));
const TomlEditor = lazy(() => import("./TomlEditor"));
const ProjectEnvironmentPanel = lazy(() => import("./ProjectEnvironmentPanel"));
const PAGE_SIZE = 6;
type Operation = "loading" | "picking" | "saving" | "installing" | "binding" | "exporting";

type ProjectLoad = {
  type: "load";
  path: string;
  source: "directory" | "session" | "input";
  stage: "ai" | "environment";
};
type ProjectAction =
  ProjectLoad | { type: "replace"; choice: PresetChoice } | { type: "install" } | { type: "close" };

interface Props {
  onNavigate?: Navigate;
  active?: boolean;
  aiKind?: AiPane;
  onAiKindChange?: (kind: AiPane) => void;
  onStageChange?: (stage: ProjectStage) => void;
  openRequest?: ProjectRequest;
  onOpened?: (path: string) => void;
}

export default function ProjectsView({
  onNavigate,
  aiKind,
  onAiKindChange,
  onStageChange,
  openRequest,
  onOpened,
  active = true,
}: Props) {
  const { enabled, preview, catalog } = useModules();
  const editor = useProjectEditor();
  const { path, setPath, content, setContent, target, original } = editor;
  const presets = useUserPresets();
  const [session, setSession] = useState(0);
  const [stage, setStageValue] = useState<ProjectStage>("environment");
  const recipeScope = useRef(Symbol());
  const displayedRecipeScope = recipeScope.current;
  function setStage(next: ProjectStage) {
    if (next !== stage) recipeScope.current = Symbol();
    setStageValue(next);
  }
  const [agent, setAgent] = useState<Client>();
  const loaded = session > 0;
  const [pending, setPending] = useState<ProjectAction | null>(null);
  const [presetMode, setPresetMode] = useState<"save" | "export" | null>(null);
  const [presetName, setPresetName] = useState("");
  const existingPreset = presets.userPresets.find((item) => item.name === presetName.trim());
  const [operation, setOperation] = useState<Operation | null>(null);
  const operationRef = useRef(false);
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [environmentRefresh, setEnvironmentRefresh] = useState(0);
  const [environmentChanged, setEnvironmentChanged] = useState(false);
  const prepareProject = useRef(Symbol());
  const displayedPrepareProject = prepareProject.current;
  const editorSection = useRef<HTMLElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!session || editorSection.current?.closest("[hidden]")) return;
    editorSection.current?.focus({ preventScroll: true });
    // 编辑区常高于可用视口。只确保文件名可见，不能为了滚到保存按钮而把页头、路径和核对提示推走。
    editorSection.current
      ?.querySelector("#project-editor-title")
      ?.scrollIntoView({ block: "nearest" });
  }, [session]);
  useEffect(() => {
    if (error || notice) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error, notice]);
  const busy = operation !== null;
  const dirty = loaded && (original === null || content !== original);
  const hasEdits = dirty && (original !== null || content.length > 0);
  const directory = target ? projectDirectory(target) : "";
  const [launchOpen, setLaunchVisible] = useState(false);
  const canLaunch = !!directory && enabled.development;
  const visibleStage = directory
    ? stage === "ai" && !enabled.ai
      ? "environment"
      : stage === "develop" && !canLaunch
        ? "environment"
        : stage
    : "environment";
  useEffect(() => {
    onStageChange?.(visibleStage);
  }, [onStageChange, visibleStage]);
  useEffect(() => {
    if ((!enabled.ai && stage === "ai") || (!enabled.development && stage === "develop")) {
      setStage("environment");
    }
  }, [enabled.ai, enabled.development, stage]);
  const canRegister = enabled.development && !preview && (!catalog || catalog.platform === "macos");
  const sessions = useProjectSessions(directory, canRegister);
  useEffect(() => {
    if (!active || !canRegister)
      setPending((action) =>
        action?.type === "load" && action.source === "session" ? null : action,
      );
  }, [active, canRegister]);
  useEffect(() => {
    if (!canLaunch || !active) setLaunchVisible(false);
  }, [active, canLaunch]);
  const checksSection = useRef<HTMLDivElement>(null);
  const focusChecksOnOpen = useRef(false);
  const [checking, setChecking] = useState<"node" | "python">();
  const [declaredTool, setDeclaredTool] = useState<"node" | "python">();
  useEffect(() => {
    if (!enabled.development || !active) setChecking(undefined);
  }, [enabled.development, active]);
  function focusChecks() {
    checksSection.current?.focus({ preventScroll: true });
    checksSection.current?.scrollIntoView({ block: "start" });
  }
  function openChecks(tool: "node" | "python") {
    if (checking === tool) focusChecks();
    else {
      focusChecksOnOpen.current = true;
      setChecking(tool);
    }
  }
  useLayoutEffect(() => {
    if (checking && focusChecksOnOpen.current) focusChecks();
    focusChecksOnOpen.current = false;
  }, [checking]);
  const consumedRequest = useRef<Props["openRequest"]>(undefined);
  useEffect(() => {
    if (directory) onOpened?.(directory);
  }, [directory, onOpened, session]);

  const [discovered, setDiscovered] = useState<DiscoveredProject[] | null>(null);
  const projectTools = discovered?.find((entry) =>
    sameProjectDirectory(entry.path, directory),
  )?.tools;
  const prefersPython = projectTools?.length
    ? projectTools.includes("python") && !projectTools.includes("node")
    : /^\s*["']?(?:core:)?python["']?\s*=/m.test(original ?? "") &&
      !/^\s*["']?(?:core:)?node(?:js)?["']?\s*=/m.test(original ?? "");
  const [scanning, setScanning] = useState(true);
  const scanningRef = useRef(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return (discovered ?? []).filter((project) =>
      `${project.name} ${project.path}`.toLocaleLowerCase().includes(query),
    );
  }, [discovered, search]);
  const pageCount = Math.ceil(filtered.length / PAGE_SIZE);
  const currentPage = Math.min(page, Math.max(0, pageCount - 1));
  const visibleProjects = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  const [bindOpen, setBindOpen] = useState(false);
  const [bindSources, setBindSources] = useState<ToolSource[]>([]);
  const [bindLoading, setBindLoading] = useState(false);
  const bindLoadingRef = useRef(false);
  const [bindError, setBindError] = useState<string | null>(null);
  const [bindBusy, setBindBusy] = useState<string | null>(null);

  // ref 在下一次渲染前也能阻止重复提交；所有项目读写仍由 useProjectEditor 管理。
  async function runOperation(kind: Operation, action: () => Promise<void>) {
    if (operationRef.current) return;
    operationRef.current = true;
    setOperation(kind);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      operationRef.current = false;
      setOperation(null);
      setLoadingPath(null);
    }
  }

  async function rescan() {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanning(true);
    setScanError(null);
    try {
      setDiscovered(await discoverProjects());
      setPage(0);
    } catch (e) {
      setScanError(errorMessage(e));
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }
  useEffect(() => {
    void rescan();
  }, []);

  async function readProjectAt({ path: projectPath, source, stage: next }: ProjectLoad) {
    // 先解除旧保存目标：读取新目录失败时，保留草稿但不能误写回旧项目。
    prepareProject.current = Symbol();
    setLaunchOpen(false);
    setPath(projectPath);
    setLoadingPath(projectPath);
    setOperation("loading");
    try {
      if (!(await editor.load(projectPath, { requireExactDirectory: source !== "input" }))) return;
      setAgent(undefined);
      setStage(next === "ai" && enabled.ai ? "ai" : "environment");
      setChecking(undefined);
      setSession((value) => value + 1);
      setEnvironmentChanged(false);
    } catch (e) {
      throw new Error(`读取项目配置失败：${errorMessage(e)}`);
    }
  }
  function loadProjectAt(
    path: string,
    source: ProjectLoad["source"],
    next: ProjectLoad["stage"] = stage === "ai" && !directory && enabled.ai ? "ai" : "environment",
  ) {
    if (operationRef.current) return;
    const request: ProjectLoad = { type: "load", path, source, stage: next };
    if (hasEdits) {
      setPending(request);
      return;
    }
    void runOperation("loading", () => readProjectAt(request));
  }
  // 跨页入口复用项目切换确认。回到同一个项目只恢复编辑器，保留未保存的内容。
  useEffect(() => {
    if (!active || !openRequest || openRequest === consumedRequest.current) return;
    consumedRequest.current = openRequest;
    const next = openRequest.stage === "ai" && enabled.ai ? "ai" : "environment";
    if (operationRef.current || pending) {
      setError("当前项目操作尚未结束，请稍后再切换项目。");
    } else if (!openRequest.path) {
      setStage(next);
    } else if (sameProjectDirectory(directory, openRequest.path)) {
      onOpened?.(directory);
      setStage(next);
      if (next === "environment" && visibleStage === "environment")
        editorSection.current?.focus({ preventScroll: true });
    } else {
      loadProjectAt(openRequest.path, "directory", next);
    }
  });
  function handleLoad() {
    if (operationRef.current) return;
    if (!path.trim()) {
      setError("请输入项目目录或 mise.toml 文件路径");
      return;
    }
    // 路径末尾的空格可能是文件名的一部分，重试时必须保留已选目录。
    loadProjectAt(path, "input");
  }
  function handlePickDir() {
    void runOperation("picking", async () => {
      let selected;
      try {
        selected = await open({ directory: true, multiple: false, title: "选择项目目录" });
      } catch (e) {
        throw new Error(`选择项目目录失败：${errorMessage(e)}`);
      }
      if (typeof selected !== "string" || !selected) return;
      const request: ProjectLoad = {
        type: "load",
        path: selected,
        source: "directory",
        stage: stage === "ai" && enabled.ai ? "ai" : "environment",
      };
      if (hasEdits) setPending(request);
      else await readProjectAt(request);
    });
  }
  function handleSave(install = false) {
    if (!target || environmentChanged || operationRef.current) return;
    void runOperation(install ? "installing" : "saving", async () => {
      try {
        setNotice(await editor.save(install));
      } finally {
        setEnvironmentRefresh((value) => value + 1);
      }
    });
  }

  async function loadBindSources() {
    if (bindLoadingRef.current) return;
    bindLoadingRef.current = true;
    setBindLoading(true);
    setBindError(null);
    try {
      const sources = await detectToolSources();
      setBindSources(sources.filter((source) => ["brew", "scoop"].includes(source.manager)));
    } catch (e) {
      setBindError(errorMessage(e));
    } finally {
      bindLoadingRef.current = false;
      setBindLoading(false);
    }
  }
  function openPreparedProject() {
    if (prepareProject.current !== displayedPrepareProject || operationRef.current) return;
    setLaunchOpen(true);
  }
  function openBindDialog() {
    if (operationRef.current) return;
    setBindOpen(true);
    void loadBindSources();
  }
  function bindSource(source: ToolSource) {
    void runOperation("binding", async () => {
      setBindBusy(`${source.manager}::${source.tool}`);
      try {
        await editor.transform(async (current) => {
          const bin = await stableBinPath(source.manager, source.tool, source.path);
          return bindProjectPath(current, bin);
        });
        setNotice(`已将 ${source.tool}（${source.manager}）写入草稿。保存后请核对实际解析结果。`);
        setBindOpen(false);
      } catch (e) {
        setBindError(errorMessage(e));
      } finally {
        setBindBusy(null);
      }
    });
  }
  function openPresetName(mode: "save" | "export") {
    setPresetMode(mode);
    setPresetName(target?.split(/[\\/]/).slice(-2)[0] || "我的环境");
  }
  function saveNamedPreset() {
    const name = presetName.trim();
    if (!name || operationRef.current) return;
    if (presetMode === "save") {
      presets.save(name, content, existingPreset?.description);
      setError(null);
      setNotice(`已保存用户预设「${name}」`);
    } else {
      void handleExportPreset({ name, description: "", toml: content });
    }
    setPresetMode(null);
  }
  function handleExportPreset(choice: PresetChoice) {
    return runOperation("exporting", async () => {
      const message = await exportPresetFile(choice.name, choice.description, choice.toml);
      if (message) setNotice(message);
    });
  }
  function applyChoice(choice: PresetChoice) {
    if (operationRef.current || !target) return;
    if (content && content !== choice.toml) {
      setPending({ type: "replace", choice });
      return;
    }
    replaceDraft(choice);
  }
  function replaceDraft(choice: PresetChoice) {
    setContent(choice.toml);
    setError(null);
    setNotice(`已载入「${choice.name}」，保存后生效。`);
    editorSection.current?.focus({ preventScroll: true });
  }
  function closeProject() {
    if (operationRef.current) return;
    prepareProject.current = Symbol();
    editor.close();
    setStage("environment");
    setAgent(undefined);
    setSession(0);
    setError(null);
    setNotice(null);
    setEnvironmentChanged(false);
    document.getElementById("project-path-input")?.focus();
  }
  function confirmAction() {
    if (!pending || operationRef.current) return;
    setPending(null);
    switch (pending.type) {
      case "install":
        handleSave(true);
        break;
      case "close":
        closeProject();
        break;
      case "load":
        if (pending.source === "session" && (!active || !canRegister)) return;
        void runOperation("loading", () => readProjectAt(pending));
        break;
      case "replace":
        if (target) replaceDraft(pending.choice);
        break;
    }
  }
  function applyImported(file: PresetFile) {
    if (operationRef.current || !target) {
      setNotice(`已导入预设「${file.name}」。读取项目后，可从「我的预设」载入。`);
      return;
    }
    applyChoice({
      name: file.name,
      description: file.description ?? "",
      toml: presetToToml(toolsOf(file.tools)),
    });
  }

  const status = !target
    ? "草稿 · 待读取项目"
    : environmentChanged
      ? "项目可能已变化，请重新读取"
      : original === null
        ? "新建配置"
        : dirty
          ? "未保存"
          : "与载入内容一致";
  const canSave = !busy && !!target && !environmentChanged;
  const filename = target?.split(/[\\/]/).pop() || "mise.toml";

  function setLaunchOpen(open: boolean) {
    if (open) setStage("develop");
    setLaunchVisible(open);
  }
  const environmentContent = (
    <>
      {!directory && stage === "ai" && enabled.ai && (
        <Notice>选择并读取一个项目后，即可配置这个项目的 AI 工具。</Notice>
      )}
      <form
        className="workspace-bar project-path-form"
        onSubmit={(event) => {
          event.preventDefault();
          handleLoad();
        }}
      >
        <label className="sr-only" htmlFor="project-path-input">
          项目目录或配置文件
        </label>
        <div className="project-path-field">
          <Folder size={16} aria-hidden="true" />
          <Input
            id="project-path-input"
            placeholder="输入项目目录或 mise.toml 文件路径"
            value={path}
            disabled={busy}
            onChange={(event) => {
              setPath(event.target.value);
              setNotice(null);
            }}
            spellCheck={false}
            autoComplete="off"
          />
        </div>
        <Button variant="outline" type="submit" disabled={busy || !path.trim()}>
          {operation === "loading" ? "读取中…" : target ? "重新读取" : "读取配置"}
          <ArrowRight size={14} aria-hidden="true" />
        </Button>
      </form>

      {directory && (
        <ProjectReadiness
          key={session + "-" + environmentRefresh + "-" + environmentChanged}
          directory={directory}
          active={active && visibleStage === "environment"}
          dirty={hasEdits}
          busy={busy}
          onCheck={openChecks}
          onPreferredTool={setDeclaredTool}
          onLaunch={canLaunch && active && !busy && !pending ? openPreparedProject : undefined}
          navigate={onNavigate}
          openAi={enabled.ai ? () => setStage("ai") : undefined}
        />
      )}
      <div className={loaded ? "project-board editing" : "project-board"}>
        <section className="sheet project-picker" aria-labelledby="project-discovery-title">
          <div className="sheet-head">
            <h2 id="project-discovery-title">
              发现的项目
              {discovered !== null && <Badge variant="muted">{discovered.length}</Badge>}
            </h2>
            <div className="sheet-actions project-picker-tools">
              {!!discovered?.length && (
                <SearchBinding
                  scope="projects"
                  label="搜索项目名称或路径"
                  placeholder="搜索名称或路径"
                  value={search}
                  change={(value) => {
                    setSearch(value);
                    setPage(0);
                  }}
                  standaloneClass="project-search"
                />
              )}
              <Button
                size={discovered?.length ? "icon-sm" : "sm"}
                variant="ghost"
                aria-label={scanning ? "扫描中…" : "重新扫描"}
                title="重新扫描"
                onClick={() => void rescan()}
                disabled={scanning}
              >
                <RefreshCw
                  size={15}
                  className={scanning ? "state-spinning" : undefined}
                  aria-hidden
                />
                {!discovered?.length && (scanning ? "扫描中…" : "重新扫描")}
              </Button>
            </div>
          </div>
          <div className="sheet-body">
            {scanError && (
              <div className="project-scan-error" role="alert">
                <CircleAlert size={16} aria-hidden="true" />
                <span>
                  扫描失败：{scanError}。
                  {discovered !== null ? "已保留上次结果。" : "请重新扫描或手动选择文件夹。"}
                </span>
              </div>
            )}
            {scanning && discovered === null ? (
              <StateBlock icon={LoaderCircle} spinning title="正在扫描常用开发目录" tall />
            ) : discovered?.length === 0 ? (
              <StateBlock
                icon={FolderOpen}
                title="还没有发现项目"
                detail="选择项目文件夹，或在上方输入路径。没有 mise.toml 的项目也可以创建配置。"
                action={
                  <Button variant="secondary" onClick={handlePickDir} disabled={busy}>
                    选择项目目录
                    <ArrowRight size={14} aria-hidden="true" />
                  </Button>
                }
                tall
              />
            ) : discovered !== null && filtered.length === 0 ? (
              <StateBlock
                icon={Search}
                title="没有匹配的项目"
                detail="请检查名称或路径。"
                action={
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSearch("");
                      setPage(0);
                    }}
                  >
                    清除搜索
                  </Button>
                }
                tall
              />
            ) : (
              discovered !== null && (
                <ul
                  className="project-list sheet-rows"
                  aria-label="发现的项目列表"
                  aria-busy={scanning}
                >
                  {visibleProjects.map((project, index) => {
                    const current = sameProjectDirectory(directory, project.path);
                    const state = current
                      ? "当前项目"
                      : project.hasMiseToml
                        ? "已有配置"
                        : "未配置";
                    return (
                      <li key={project.path} className="project-entry">
                        <button
                          type="button"
                          className="project-row"
                          aria-describedby={`project-path-${index} project-state-${index} project-tools-${index}`}
                          aria-label={`载入 ${project.name}`}
                          aria-current={current ? "true" : undefined}
                          onClick={() => loadProjectAt(project.path, "directory")}
                          disabled={busy}
                          title={`${project.path} · ${state}${project.tools.length ? " · 推断工具 " + project.tools.join(" / ") : ""}`}
                        >
                          {loadingPath === project.path ? (
                            <LoaderCircle size={18} className="state-spinning" aria-hidden="true" />
                          ) : current ? (
                            <FolderOpen size={18} aria-hidden="true" />
                          ) : (
                            <Folder size={18} aria-hidden="true" />
                          )}
                          <span className="project-row-info">
                            <strong>{project.name}</strong>
                            <span className="project-path" id={`project-path-${index}`}>
                              {project.path}
                            </span>
                          </span>
                          <span
                            className="project-tools"
                            id={`project-tools-${index}`}
                            title={
                              project.tools.length
                                ? "仅按项目文件推断，版本与实际生效情况需核对"
                                : undefined
                            }
                          >
                            {project.tools.length > 0 && <>推断 · {project.tools.join(" / ")}</>}
                          </span>
                          <Badge
                            id={`project-state-${index}`}
                            className="project-row-state"
                            variant={project.hasMiseToml ? "secondary" : "muted"}
                          >
                            {state}
                          </Badge>
                          {current ? (
                            <Check size={16} aria-hidden="true" />
                          ) : (
                            <ChevronRight size={16} aria-hidden="true" />
                          )}
                        </button>
                        {!loaded && enabled.ai && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="project-open-ai"
                            disabled={busy}
                            aria-label={`配置 ${project.name} 的 AI 工具`}
                            onClick={() => loadProjectAt(project.path, "directory", "ai")}
                          >
                            <Blocks size={15} /> AI 配置
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
            )}
            {filtered.length > 0 && (
              <div className="project-list-footer">
                <span aria-live="polite">
                  {currentPage * PAGE_SIZE + 1}–
                  {Math.min((currentPage + 1) * PAGE_SIZE, filtered.length)} / {filtered.length}{" "}
                  个项目
                </span>
                {pageCount > 1 && (
                  <nav className="project-pagination" aria-label="项目列表分页">
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="上一页项目"
                      disabled={currentPage === 0}
                      onClick={() => setPage(currentPage - 1)}
                    >
                      <ChevronLeft size={16} />
                    </Button>
                    <span>
                      {currentPage + 1} / {pageCount}
                    </span>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="下一页项目"
                      disabled={currentPage === pageCount - 1}
                      onClick={() => setPage(currentPage + 1)}
                    >
                      <ChevronRight size={16} />
                    </Button>
                  </nav>
                )}
              </div>
            )}
          </div>
        </section>
        {loaded && (
          <section
            className="sheet project-editor-section"
            aria-labelledby="project-editor-title"
            tabIndex={-1}
            ref={editorSection}
          >
            <div className="sheet-head">
              <h2 id="project-editor-title">
                <FileCode2 size={16} aria-hidden="true" />
                {filename}
                <small className="project-line-count">{content.split("\n").length} 行</small>
              </h2>
              <div className="sheet-actions">
                <span
                  className={dirty || environmentChanged || !target ? "project-dirty" : undefined}
                >
                  {status}
                </span>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={busy}
                  title="关闭项目"
                  aria-label="关闭项目"
                  onClick={() => (hasEdits ? setPending({ type: "close" }) : closeProject())}
                >
                  <X size={15} />
                </Button>
              </div>
            </div>
            <div className="sheet-body">
              <div
                className="project-editor"
                role="group"
                aria-label="mise.toml 配置编辑器"
                inert={busy}
              >
                <Suspense fallback={<StateBlock size="sm">编辑器加载中…</StateBlock>}>
                  <TomlEditor
                    key={session}
                    value={content}
                    onChange={(value) => {
                      if (!operationRef.current) {
                        if (value !== content) recipeScope.current = Symbol();
                        setContent(value);
                        setNotice(null);
                      }
                    }}
                    onSave={() => {
                      if (canSave) handleSave();
                    }}
                  />
                </Suspense>
              </div>
              {enabled.development &&
                active &&
                visibleStage === "environment" &&
                target &&
                original !== null &&
                content === original &&
                !busy &&
                !environmentChanged &&
                (filename === "mise.toml" || filename === ".mise.toml") && (
                  <ProjectRecipeDraft
                    key={session}
                    target={target}
                    body={original}
                    current={() =>
                      recipeScope.current === displayedRecipeScope &&
                      prepareProject.current === displayedPrepareProject &&
                      !operationRef.current
                    }
                  />
                )}
              {active && visibleStage === "environment" && target && hasEdits && !busy && (
                <ProjectDraftReview
                  key={session}
                  target={target}
                  original={original}
                  draft={content}
                />
              )}
              <div className="project-editor-actions">
                {target && (
                  <p className="project-target-hint">
                    保存到 <code>{target}</code>
                  </p>
                )}
                {enabled.development && (
                  <div className="project-secondary-actions">
                    <Button variant="ghost" size="sm" onClick={openBindDialog} disabled={busy}>
                      <Link2 size={14} aria-hidden="true" />
                      整机环境绑定
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openPresetName("save")}
                      disabled={busy}
                    >
                      <BookmarkPlus size={14} aria-hidden="true" />
                      保存为用户预设
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => openPresetName("export")}
                      disabled={busy}
                    >
                      <Download size={14} aria-hidden="true" />
                      导出为预设
                    </Button>
                  </div>
                )}
                <div className="project-primary-actions">
                  {enabled.development && target && (
                    <Button
                      variant="link"
                      size="sm"
                      className="project-check-link"
                      onClick={() =>
                        checking
                          ? focusChecks()
                          : openChecks(declaredTool ?? (prefersPython ? "python" : "node"))
                      }
                    >
                      <ScanLine size={15} />
                      核对环境
                    </Button>
                  )}
                  {enabled.development && (
                    <Button
                      variant="outline"
                      onClick={() => setPending({ type: "install" })}
                      disabled={!canSave}
                    >
                      {operation === "installing" ? "正在安装…" : "保存并安装"}
                    </Button>
                  )}
                  <Button
                    onClick={() => handleSave()}
                    disabled={!canSave}
                    aria-keyshortcuts="Control+S Meta+S"
                    title="在编辑器中按 ⌘S 或 Ctrl+S 保存"
                  >
                    <Save size={15} aria-hidden="true" />
                    {operation === "saving" ? "保存中…" : "保存配置"}
                  </Button>
                </div>
              </div>
            </div>
          </section>
        )}
      </div>

      {enabled.development && (
        <details className="project-presets">
          <summary>
            <Layers size={17} aria-hidden="true" />
            <strong>项目预设</strong>
            <span>{target ? "选择预设载入编辑器" : "读取项目后可应用预设"}</span>
            <ChevronRight className="project-details-chevron" size={16} aria-hidden="true" />
          </summary>
          <fieldset className="project-preset-content" disabled={busy} aria-label="项目环境预设">
            <PresetLibrary
              presets={presets}
              useHint="载入到当前项目"
              useDisabled={busy || !target}
              useDisabledHint={busy ? "请等待当前操作完成" : "请先读取项目，再应用预设"}
              onUse={applyChoice}
              onExport={(choice) => void handleExportPreset(choice)}
              onImported={applyImported}
              onError={setError}
            />
          </fieldset>
          {onNavigate && (
            <Button variant="link" size="sm" onClick={() => onNavigate("preset")}>
              管理整机预设 <ArrowRight size={14} aria-hidden="true" />
            </Button>
          )}
        </details>
      )}

      {enabled.development && target && (
        <div ref={checksSection} tabIndex={-1} className="project-checks" hidden={!checking}>
          {checking && active && visibleStage === "environment" && (
            <Suspense fallback={<p role="status">正在加载项目环境核对…</p>}>
              <ProjectEnvironmentPanel
                key={session}
                preferredTool={checking}
                onSelectTool={setChecking}
                path={target}
                dirty={hasEdits}
                needsReload={environmentChanged}
                busy={busy}
                refreshKey={environmentRefresh}
                onChanged={() => {
                  if (prepareProject.current !== displayedPrepareProject) return;
                  setEnvironmentChanged(true);
                  setNotice("项目环境操作已结束，重新读取配置后才能保存。");
                }}
              />
            </Suspense>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className="view project-view">
      <WorkspaceHeader
        page="projects"
        actions={
          <>
            <Button
              variant={directory ? "outline" : "default"}
              onClick={handlePickDir}
              disabled={busy}
            >
              <FolderOpen size={16} aria-hidden="true" />
              {operation === "picking" ? "选择中…" : directory ? "切换项目" : "选择文件夹"}
            </Button>
          </>
        }
      />
      {(notice || error) && (
        <div ref={feedback}>
          {error && (
            <Notice tone="error" onDismiss={() => setError(null)}>
              {error}
            </Notice>
          )}
          {notice && (
            <Notice tone="success" onDismiss={() => setNotice(null)}>
              {notice}
            </Notice>
          )}
        </div>
      )}

      {directory && (
        <>
          <div className="workspace-bar project-context">
            <FolderOpen size={17} aria-hidden="true" />
            <code>{directory}</code>
          </div>
          {(enabled.ai || canLaunch) && (
            <WorkspaceChoices label="项目开发流程">
              <WorkspaceChoice
                label={enabled.development ? "准备环境" : "项目配置"}
                icon={<Layers />}
                selected={visibleStage === "environment"}
                aria-controls="project-environment-stage"
                disabled={busy}
                onClick={() => setStage("environment")}
              />
              {enabled.ai && (
                <WorkspaceChoice
                  label="AI 配置"
                  icon={<Blocks />}
                  selected={visibleStage === "ai"}
                  aria-controls="project-ai-stage"
                  disabled={busy}
                  onClick={() => setStage("ai")}
                />
              )}
              {canLaunch && (
                <WorkspaceChoice
                  label="继续开发"
                  icon={<SquareTerminal />}
                  selected={visibleStage === "develop"}
                  aria-controls="project-develop-stage"
                  disabled={busy}
                  onClick={() => setStage("develop")}
                />
              )}
            </WorkspaceChoices>
          )}
        </>
      )}
      {canLaunch && (
        <section
          id="project-develop-stage"
          className={visibleStage === "develop" ? "project-develop-card" : undefined}
          aria-labelledby={visibleStage === "develop" ? "project-develop-title" : undefined}
        >
          {visibleStage === "develop" && (
            <>
              <h2 id="project-develop-title" className="panel-title">
                在当前项目继续开发
              </h2>
              <p>先核对运行时版本，再确认要打开的终端或 IDE。打开应用不会补装依赖或启动 Agent。</p>
            </>
          )}
          <div
            className={
              visibleStage === "develop" ? "project-develop-actions" : "workspace-page-actions"
            }
          >
            <ProjectLaunch
              key={session}
              directory={directory}
              dirty={hasEdits}
              busy={busy}
              open={launchOpen && active}
              sessions={canRegister && active ? sessions : undefined}
              onOpenChange={setLaunchVisible}
            />
            {visibleStage === "develop" && enabled.ai && (
              <Button variant="outline" disabled={busy} onClick={() => setStage("ai")}>
                <Blocks size={16} aria-hidden="true" />
                {agent ? "查看 " + clientLabels[agent] + " 配置" : "选择 Agent 配置"}
              </Button>
            )}
          </div>
          {active &&
            visibleStage === "develop" &&
            catalog?.platform === "macos" &&
            canRegister &&
            !busy &&
            !hasEdits &&
            target &&
            !environmentChanged && <ProjectWorktreeLink key={session} />}
          {active && visibleStage === "develop" && target && !busy && !environmentChanged && (
            <ProjectResourcePlanner key={session} />
          )}
          {visibleStage === "develop" && agent && enabled.ai && (
            <p>{clientLabels[agent]}：请在目标窗口中手动启动并核对项目配置。</p>
          )}
        </section>
      )}
      {active && canRegister && (
        <SessionSwitcher
          key={directory}
          controls={sessions}
          busy={busy}
          onSwitch={(path) => loadProjectAt(path, "session")}
        />
      )}
      {active && sessions.session && (
        <ProjectSession
          key={`${session}-${sessions.session.revision}`}
          directory={directory}
          session={sessions.session}
          busy={busy}
          onEnd={sessions.end}
        />
      )}

      <div
        id="project-environment-stage"
        className="project-stage"
        hidden={visibleStage !== "environment"}
      >
        {environmentContent}
      </div>

      {directory && enabled.ai && (
        <div id="project-ai-stage" className="project-stage" hidden={visibleStage !== "ai"}>
          {visibleStage === "ai" && active && (
            <Suspense fallback={<StateBlock size="md">正在加载项目 AI 配置…</StateBlock>}>
              <AiWorkspace
                key={session}
                project={directory}
                kind={aiKind}
                setKind={onAiKindChange}
                preview={preview}
                agent={agent}
                onAgentChange={setAgent}
              />
            </Suspense>
          )}
        </div>
      )}

      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
      >
        <DialogContent>
          <div className="dialog-head">
            <DialogTitle>
              {pending?.type === "install"
                ? "保存并安装项目工具"
                : pending?.type === "replace"
                  ? "载入预设"
                  : "有未保存的修改"}
            </DialogTitle>
          </div>
          <div className="dialog-body">
            <DialogDescription className="project-dialog-description">
              {pending?.type === "install" ? (
                <>
                  将先保存到 <code>{target}</code>，再用 mise
                  安装项目声明的工具。安装失败时，已保存的配置仍会保留。
                </>
              ) : pending?.type === "replace" ? (
                <>
                  「{pending.choice.name}
                  」将替换编辑器中的全部配置，包括环境变量和任务。保存前不会写入项目。
                </>
              ) : pending?.type === "load" ? (
                <>
                  读取 <code>{pending.path}</code> 后，当前草稿中的修改将丢失。
                </>
              ) : pending?.type === "close" ? (
                "关闭项目后将丢失当前草稿中的修改。"
              ) : null}
            </DialogDescription>
          </div>
          <div className="dialog-foot">
            <Button variant="outline" onClick={() => setPending(null)}>
              取消
            </Button>
            <Button onClick={confirmAction}>
              {pending?.type === "install"
                ? "确认保存并安装"
                : pending?.type === "replace"
                  ? "替换草稿"
                  : pending?.type === "close"
                    ? "放弃修改并关闭"
                    : "放弃修改并读取"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={presetMode !== null}
        onOpenChange={(open) => {
          if (!open) setPresetMode(null);
        }}
      >
        <DialogContent>
          <div className="dialog-head">
            <DialogTitle>{presetMode === "save" ? "保存为用户预设" : "导出为预设"}</DialogTitle>
          </div>
          <form
            className="project-naming-form"
            onSubmit={(e) => {
              e.preventDefault();
              saveNamedPreset();
            }}
          >
            <div className="dialog-body">
              <DialogDescription className="project-dialog-description">
                {presetMode === "save"
                  ? "完整草稿将保存在本机预设库，请检查配置中是否包含敏感信息。"
                  : "导出当前配置中的工具和版本，选择保存位置后写入文件。"}
              </DialogDescription>
              <label className="field-label" htmlFor="project-preset-name">
                预设名称
              </label>
              <Input
                id="project-preset-name"
                value={presetName}
                onChange={(event) => setPresetName(event.target.value)}
                required
              />
              {existingPreset && presetMode === "save" && (
                <p className="project-dirty">已有同名预设，保存将替换原内容。</p>
              )}
            </div>
            <div className="dialog-foot">
              <Button variant="outline" type="button" onClick={() => setPresetMode(null)}>
                取消
              </Button>
              <Button type="submit" disabled={!presetName.trim()}>
                {presetMode === "export"
                  ? "选择保存位置"
                  : existingPreset
                    ? "覆盖预设"
                    : "保存预设"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={bindOpen}
        onOpenChange={(open) => {
          if (operation !== "binding") setBindOpen(open);
        }}
      >
        <DialogContent className="w-[460px] p-0" showClose={operation !== "binding"}>
          <div className="dialog-head">
            <DialogTitle>绑定整机环境</DialogTitle>
          </div>
          <div className="dialog-body">
            <DialogDescription className="project-bind-description">
              将 Homebrew 或 Scoop 维护的稳定路径写入草稿的 <code>[env] _.path</code>
              。保存后请核对实际解析结果。
            </DialogDescription>
            {bindError && (
              <div className="project-scan-error" role="alert">
                <CircleAlert size={16} aria-hidden="true" />
                <span>{bindError}</span>
                <Button
                  variant="secondary"
                  onClick={() => void loadBindSources()}
                  disabled={busy || bindLoading}
                >
                  重新检测
                </Button>
              </div>
            )}
            {bindLoading ? (
              <StateBlock icon={LoaderCircle} spinning title="正在检测可绑定的运行时…" />
            ) : !bindError && bindSources.length === 0 ? (
              <StateBlock detail="未发现可通过稳定路径绑定的运行时。" />
            ) : (
              !bindError && (
                <div className="adopt-list">
                  {bindSources.map((source) => (
                    <div
                      className="adopt-row"
                      key={`${source.manager}:${source.tool}:${source.path}`}
                    >
                      <span className="adopt-info">
                        {source.manager} · {source.tool} · {source.version}
                      </span>
                      <Button
                        variant="default"
                        size="xs"
                        disabled={busy}
                        onClick={() => bindSource(source)}
                      >
                        {bindBusy === `${source.manager}::${source.tool}` ? "绑定中…" : "写入配置"}
                      </Button>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
          <div className="dialog-foot">
            <Button
              variant="outline"
              onClick={() => setBindOpen(false)}
              disabled={operation === "binding"}
            >
              关闭
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
