import {
  useCallback,
  lazy,
  Suspense,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { RefreshCw, ScanLine } from "lucide-react";
import type {
  EnvironmentContext,
  ProjectCandidate,
  RequirementMatch,
} from "../api/projectEnvironment";
import { useModules } from "../lib/modules";
import { evidenceWindow, useExpiredEvidence, type EvidenceWindow } from "../lib/projectEvidence";
import { projectDirectory } from "../lib/recentProjects";
import PythonProjectReport from "./PythonProjectReport";
import { useProjectEnvironment, usePythonProjectEnvironment } from "../lib/useProjectEnvironment";
import "./ProjectEnvironmentPanel.css";
import { Button } from "./ui/button";
const OperationPlanDialog = lazy(() => import("./OperationPlanDialog"));
const MATCH: Record<RequirementMatch, string> = {
  satisfied: "满足声明",
  mismatch: "版本不匹配",
  unknown: "是否满足未知",
};
function ContextCard({
  title,
  result,
  stale,
}: {
  title: string;
  result: EnvironmentContext;
  stale: boolean;
}) {
  const mismatch = result.requirementMatch === "mismatch" || result.selectionMatch === "mismatch";
  return (
    <section
      className={`project-env-context${mismatch && !stale ? " project-env-mismatch" : ""}`}
      aria-label={title}
    >
      <h3>{title}</h3>
      <p>
        {stale
          ? "上次结果 · 待重新核对"
          : result.status === "verified"
            ? `已核对 ${result.version ?? "未知版本"} · ${MATCH[result.requirementMatch]}`
            : result.status === "notRequested"
              ? "尚未探测"
              : result.status === "changed"
                ? `来源已变化 · ${result.version ?? "版本未知"}`
                : "实际解析未知"}
      </p>
      {mismatch && !stale && <strong>版本不匹配，不能确认环境满足</strong>}
      {result.executablePath && <code>{result.executablePath}</code>}
      <p className="project-env-note">{result.reason}</p>
    </section>
  );
}
interface Props {
  path: string;
  active?: boolean;
  dirty: boolean;
  busy: boolean;
  needsReload?: boolean;
  refreshKey: number;
  onChanged: () => void;
}
type Tool = "node" | "python";
type CheckProps = Props & { selector: ReactNode };

export default function ProjectEnvironmentPanel({
  preferredTool = "node",
  onSelectTool,
  ...props
}: Props & { preferredTool?: Tool; onSelectTool?: (tool: Tool) => void }) {
  const [localTool, setLocalTool] = useState<Tool>(preferredTool);
  const selected = onSelectTool ? preferredTool : localTool;
  const select = onSelectTool ?? setLocalTool;
  const selector = (
    <div className="project-tool-select" role="group" aria-label="核对项目环境">
      {(["node", "python"] as const).map((tool) => (
        <button key={tool} aria-pressed={selected === tool} onClick={() => select(tool)}>
          {tool === "node" ? "Node.js" : "Python"}
        </button>
      ))}
    </div>
  );
  const Checks = selected === "python" ? PythonChecks : NodeChecks;
  return <Checks {...props} selector={selector} />;
}

function PythonChecks(props: CheckProps) {
  const { path, active = true, refreshKey } = props;
  const directory = projectDirectory(path);
  const state = usePythonProjectEnvironment(directory, active, refreshKey);
  const [retired, setRetired] = useState<typeof state.report>();
  const retiredReport = useRef<typeof state.report>(undefined);
  const report = state.report;
  const scope = useMemo(() => ({}), [report, path, active, refreshKey, state.loading]);
  const liveScope = useRef<typeof scope | undefined>(undefined);
  useLayoutEffect(() => {
    liveScope.current = scope;
    return () => {
      liveScope.current = undefined;
    };
  }, [scope]);
  const evidenceCurrent = useCallback(
    () =>
      liveScope.current === scope && active && !state.loading && retiredReport.current !== report,
    [scope, active, state.loading, report],
  );
  function refreshPython() {
    if (liveScope.current !== scope || !active || state.loading) return;
    if (report && retiredReport.current !== report) {
      retiredReport.current = report;
      setRetired(report);
    }
    void state.refresh();
  }
  return (
    <CheckFrame {...props} title="Python" state={state} onRefresh={refreshPython}>
      {state.report && (
        <PythonProjectReport
          report={state.report}
          snapshotObservedAt={state.snapshotObservedAt}
          path={path}
          refreshing={state.loading}
          stale={state.stale || retired === report}
          evidenceCurrent={evidenceCurrent}
          canPlan={
            active &&
            !state.loading &&
            retired !== report &&
            !state.stale &&
            !props.dirty &&
            !props.needsReload &&
            !props.busy
          }
          onFinished={(bound) => {
            if (bound) props.onChanged();
            refreshPython();
          }}
        />
      )}
    </CheckFrame>
  );
}

type DeclaredInstall = { version: string; current: () => boolean; evidence: EvidenceWindow };
type DeclaredDialog = { version: string; current: () => boolean; offer: DeclaredInstall };
type LegacyDialog = { target: ProjectCandidate | "install"; entry: object };
type InstallReadback = {
  version: string;
  verified: boolean;
  evidence: EvidenceWindow;
  request?: string;
  attempted: boolean;
  pending: boolean;
};

function NodeChecks({
  selector,
  path,
  active = true,
  dirty,
  busy,
  needsReload = false,
  refreshKey,
  onChanged,
}: CheckProps) {
  const { catalog } = useModules();
  const state = useProjectEnvironment(path, active, refreshKey);
  const [legacy, setLegacy] = useState<LegacyDialog>();
  const planning = legacy?.target;
  const [declaredPlan, setDeclaredPlan] = useState<DeclaredDialog>();
  const [submitted, setSubmitted] = useState<DeclaredDialog>();
  const [background, setBackground] = useState(false);
  const liveDialog = useRef<DeclaredDialog | LegacyDialog | undefined>(undefined);
  const liveOffer = useRef<DeclaredInstall | undefined>(undefined);
  const [candidateLimit, setCandidateLimit] = useState(64);
  const report = state.report;
  const [usedSnapshot, setUsedSnapshot] = useState<string>();
  const retired = !!usedSnapshot && usedSnapshot === state.snapshotId;
  const canPlan = Boolean(
    report && !retired && !state.stale && !dirty && !needsReload && !busy && active,
  );
  const followupScope = useMemo(
    () => ({ path, active, refreshKey, revision: catalog?.revision }),
    [path, active, refreshKey, catalog?.revision],
  );
  const liveFollowupScope = useRef<typeof followupScope | undefined>(undefined);
  const followup = useRef<InstallReadback | undefined>(undefined);
  const [installReadback, setInstallReadback] = useState<InstallReadback>();
  const [, renderFollowup] = useState(0);
  useLayoutEffect(() => {
    liveFollowupScope.current = followupScope;
    setInstallReadback(undefined);
    return () => {
      liveFollowupScope.current = undefined;
      followup.current = undefined;
    };
  }, [followupScope]);
  const receiptExpired = useExpiredEvidence(installReadback?.evidence);

  function finishDeclared(request: DeclaredDialog, verified: boolean) {
    if (liveDialog.current !== request || liveFollowupScope.current !== followupScope) return;
    const item: InstallReadback = {
      version: request.version,
      verified,
      attempted: false,
      pending: false,
      evidence: evidenceWindow(),
    };
    closeDeclared(request);
    setUsedSnapshot(state.snapshotId);
    followup.current = item;
    setInstallReadback(item);
  }

  async function readInstalled(item: InstallReadback) {
    const current = () =>
      liveFollowupScope.current === followupScope &&
      followup.current === item &&
      item.evidence.fresh();
    if (!current() || state.loading || busy || dirty || needsReload || item.attempted) return;
    item.attempted = true;
    item.pending = true;
    renderFollowup((v) => v + 1);
    try {
      await state.refresh(undefined, (id) => {
        if (current()) item.request = id;
      });
    } finally {
      if (current()) {
        item.pending = false;
        renderFollowup((v) => v + 1);
      }
    }
  }

  const currentReadback =
    installReadback &&
    followup.current === installReadback &&
    liveFollowupScope.current === followupScope &&
    !receiptExpired
      ? installReadback
      : undefined;
  const confirmedInventory =
    currentReadback?.request &&
    canPlan &&
    report &&
    state.snapshotId === currentReadback.request &&
    report.snapshotRequestId === currentReadback.request &&
    report.projectDirectory === projectDirectory(path) &&
    report.inventoryComplete &&
    report.requirementState === "supported" &&
    report.selection.scope === "project" &&
    report.selection.kind === "mise" &&
    report.selection.request === currentReadback.version &&
    report.selection.path === report.configurationPath &&
    report.declarations.length > 0 &&
    report.declarations.every((row) => row.supported && row.requirement === currentReadback.version)
      ? report.candidates.filter(
          ({ providerPackage, version, usable, requirementMatch }) =>
            providerPackage.providerId === "mise" &&
            providerPackage.packageId === "node" &&
            providerPackage.kind === "runtime" &&
            providerPackage.platform === "macos" &&
            version === currentReadback.version &&
            usable &&
            requirementMatch === "satisfied",
        )
      : undefined;

  const matches =
    report?.candidates.filter(
      (candidate) => candidate.usable && candidate.requirementMatch === "satisfied",
    ) ?? [];
  const exactOffer = useMemo(() => {
    if (
      !canPlan ||
      !report ||
      !state.snapshotId ||
      catalog?.platform !== "macos" ||
      report.projectDirectory !== projectDirectory(path) ||
      report.configurationPath !== path ||
      report.snapshotRequestId !== state.snapshotId ||
      report.requirementState !== "supported" ||
      !report.inventoryComplete ||
      report.candidates.some((candidate) => candidate.requirementMatch !== "mismatch") ||
      report.selection.kind !== "mise" ||
      report.selection.scope !== "project" ||
      report.selection.path !== report.configurationPath
    )
      return;
    const version = report.selection.request;
    if (
      !version ||
      !/^(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})$/u.test(version) ||
      !report.declarations.some(
        (row) =>
          (row.source === "mise tools.node" || row.source === "mise tools.core:node") &&
          row.path === report.configurationPath,
      ) ||
      !report.declarations.every((row) => row.supported && row.requirement === version)
    )
      return;
    const evidence = evidenceWindow(report.observedAt, state.snapshotObservedAt);
    const offer: DeclaredInstall = {
      version,
      evidence,
      current: () => liveOffer.current === offer && evidence.fresh(),
    };
    return offer;
  }, [canPlan, report, state.snapshotId, state.snapshotObservedAt, catalog, path, refreshKey]);
  const offerExpired = useExpiredEvidence(exactOffer?.evidence);
  const entry = useMemo(() => ({}), [report, canPlan, path, refreshKey]);
  const liveEntry = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    liveEntry.current = entry;
    liveOffer.current = exactOffer;
    return () => {
      liveEntry.current = undefined;
      liveOffer.current = undefined;
    };
  }, [exactOffer, entry]);
  // 编辑草稿或取消目录选择会暂时撤销预览资格，不影响已提交任务的归属。
  const exactDialog = submitted ?? (declaredPlan?.offer === exactOffer ? declaredPlan : undefined);
  useLayoutEffect(() => {
    if (declaredPlan && !exactDialog && liveDialog.current === declaredPlan) {
      liveDialog.current = undefined;
      setDeclaredPlan(undefined);
    }
  }, [declaredPlan, exactDialog]);
  useLayoutEffect(() => {
    liveDialog.current = undefined;
    setDeclaredPlan(undefined);
    setSubmitted(undefined);
    setBackground(false);
    setLegacy(undefined);
    return () => {
      liveDialog.current = undefined;
    };
  }, [followupScope]);
  function openLegacy(target: LegacyDialog["target"]) {
    if (!canPlan || liveEntry.current !== entry || liveDialog.current) return;
    const dialog = { target, entry };
    liveDialog.current = dialog;
    setLegacy(dialog);
  }
  function openDeclared(offer: DeclaredInstall) {
    if (!offer.current() || liveDialog.current || followup.current?.evidence.fresh()) return;
    const request: DeclaredDialog = {
      offer,
      version: offer.version,
      current: () => liveDialog.current === request && offer.current(),
    };
    liveDialog.current = request;
    setDeclaredPlan(request);
  }
  function closeDeclared(request: DeclaredDialog) {
    if (liveDialog.current !== request) return;
    liveDialog.current = undefined;
    setDeclaredPlan(undefined);
    setSubmitted(undefined);
    setBackground(false);
  }
  return (
    <CheckFrame
      title="Node"
      state={state}
      selector={selector}
      active={active}
      busy={busy}
      dirty={dirty}
      needsReload={needsReload}
    >
      {background && <p role="status">Node.js 安装已在后台执行，请等待本次回执。</p>}
      {currentReadback && (
        <div className="project-env-note">
          <p role="status">
            {currentReadback.verified
              ? `安装回执：已核验本机 Node.js ${currentReadback.version}；还未确认项目实际使用版本。`
              : `Node.js ${currentReadback.version} 安装结果未知；不会自动重试。`}
          </p>
          {!currentReadback.attempted ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={state.loading || busy || dirty || needsReload}
              onClick={() => void readInstalled(currentReadback)}
            >
              核对安装后的项目候选
            </Button>
          ) : currentReadback.pending || state.loading ? (
            <p>正在核对本次清单与项目声明…</p>
          ) : (
            <p role="status">
              {confirmedInventory?.length === 1
                ? "这次读取找到同版本的一个可用 mise 候选，满足项目声明；项目和终端实际使用的版本仍未核对。"
                : "无法从这次读取确认匹配候选。请在当前项目重新核对来源与声明。"}
            </p>
          )}
        </div>
      )}
      {report ? (
        <div className="project-env-report">
          {(state.stale || retired) && (
            <p role="status">上次结果 · 当前项目或清单已变化，等待重新核对。</p>
          )}
          {report.issues.length > 0 && (
            <ul className="project-env-warning" aria-label="项目环境问题">
              {report.issues.map((item) => (
                <li key={item.code}>{item.message}</li>
              ))}
            </ul>
          )}
          <div className="project-env-declarations">
            <section aria-label="Node 声明要求">
              <h3>声明要求</h3>
              <p>
                {report.requirementState === "conflict"
                  ? "声明存在冲突"
                  : report.requirementState === "unknown"
                    ? "部分声明无法确定"
                    : report.requirementState === "unspecified"
                      ? "未声明 Node 版本要求"
                      : "已解析版本范围"}
              </p>
              {report.declarations.length ? (
                <ul>
                  {report.declarations.map((declaration, index) => (
                    <li key={index}>
                      <strong>{declaration.source}</strong> ·{" "}
                      <code>{declaration.requirement ?? "要求未知"}</code>
                      <p>
                        <code>{declaration.path}</code>
                      </p>
                      {declaration.reason && <p>{declaration.reason}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>工具指纹或 package.json 存在不能证明版本满足。</p>
              )}
            </section>
            <section aria-label="Node 配置选择">
              <h3>配置选择</h3>
              <p>
                {report.selection.scope === "global" ? "全局配置中的选择" : "项目选择"} ·{" "}
                {report.selection.kind === "mise"
                  ? `mise ${report.selection.request ?? "未知"}`
                  : report.selection.kind === "path"
                    ? "项目 PATH"
                    : "尚未确认"}
              </p>
              {report.selection.path && <code>{report.selection.path}</code>}
              {report.selection.pathEntries.map((entry) => (
                <p key={entry}>
                  <code>{entry}</code>
                </p>
              ))}
              {report.selection.reason && <p>{report.selection.reason}</p>}
            </section>
          </div>
          <div className="project-env-contexts">
            <ContextCard
              title="项目受控上下文"
              result={report.controlled}
              stale={state.stale || retired}
            />
            <ContextCard
              title="应用继承 PATH"
              result={report.applicationPath}
              stale={state.stale || retired}
            />
            <ContextCard
              title="用户终端与 IDE"
              result={report.terminal}
              stale={state.stale || retired}
            />
          </div>
          <p className="project-env-note">
            受控验证只检查选中的 Node，不加载项目环境表达式、钩子或任务，也不会自动安装。终端和 IDE
            需单独确认。
          </p>
          <section aria-label="Node 可用候选">
            <div className="project-env-heading">
              <h3>本机实例 · {state.stale || retired ? "待核对" : `${matches.length} 个匹配`}</h3>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openLegacy("install")}
                disabled={!canPlan || background || report.requirementState === "conflict"}
              >
                预览 Node 安装计划
              </Button>
            </div>
            {offerExpired && <p role="status">核对已过期，请刷新来源与声明。</p>}
            {exactOffer && !offerExpired && !currentReadback && !background && (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    openDeclared(exactOffer);
                  }}
                >
                  使用已声明的 Node.js {exactOffer.version} 预览安装
                </Button>
                <p>仅带入精确版本；安装仍需另行生成预览并确认，不绑定项目或验证实际运行环境。</p>
              </div>
            )}
            {!report.inventoryComplete && <p>部分来源未完整读取，不能据此断言没有安装。</p>}
            {!state.stale && !retired && !matches.length && (
              <p>
                {report.requirementState === "conflict"
                  ? "请先解决声明冲突，再选择安装或绑定。"
                  : report.requirementState !== "supported"
                    ? "请先明确可解析的版本声明，再判断候选是否满足。"
                    : report.inventoryComplete
                      ? "完整来源范围内未发现可确认满足声明的实例。"
                      : "当前没有可确认的匹配实例，可刷新来源后重试。"}
              </p>
            )}
            <ul className="project-env-candidates">
              {report.candidates.slice(0, candidateLimit).map((candidate) => (
                <li key={candidate.installationId}>
                  <div>
                    <strong>
                      {candidate.providerPackage.providerId} · {candidate.version ?? "未知版本"}
                    </strong>
                    <span>
                      {state.stale || retired
                        ? "上次记录"
                        : `${MATCH[candidate.requirementMatch]} · ${candidate.usable ? "来源已验证" : "来源待确认"}`}
                    </span>
                    <code>{candidate.locator}</code>
                    {candidate.reason && <p>{candidate.reason}</p>}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      !canPlan ||
                      !candidate.usable ||
                      candidate.requirementMatch !== "satisfied" ||
                      report.requirementState !== "supported"
                    }
                    onClick={() => openLegacy(candidate)}
                  >
                    预览绑定此实例到项目
                  </Button>
                </li>
              ))}
            </ul>
            {report.candidates.length > candidateLimit && (
              <Button
                variant="link"
                size="sm"
                onClick={() => setCandidateLimit((limit) => limit + 64)}
              >
                展示更多实例（剩余 {report.candidates.length - candidateLimit} 个）
              </Button>
            )}
            <p className="project-env-note">
              mise 支持精确版本，Homebrew 由 formula 决定版本。安装后仍需选择实例并核对。
            </p>
          </section>
          <details>
            <summary>核对证据与范围</summary>
            <p>读取时间：{new Date(report.observedAt).toLocaleString("zh-CN")}</p>
            <p>
              清单身份：<code>{report.snapshotRequestId}</code>
            </p>
            <ul>
              {report.files
                .filter((file) => file.exists)
                .map((file) => (
                  <li key={file.path}>
                    <code>{file.path}</code>
                    <p>
                      SHA-256：<code>{file.sha256}</code>
                    </p>
                  </li>
                ))}
            </ul>
          </details>
        </div>
      ) : (
        !state.loading && !state.error && <p>选择并读取项目后开始核对；尚未确认实际运行版本。</p>
      )}
      {exactDialog && state.snapshotId && !background && (
        <Suspense fallback={<p role="status">正在加载操作计划…</p>}>
          <OperationPlanDialog
            key="declared-node"
            snapshotRequestId={state.snapshotId}
            installationId={null}
            initialAction="install"
            projectNodeInstall={exactDialog}
            onSubmitted={() => setSubmitted(exactDialog)}
            projectReviewExpired={offerExpired}
            onBackground={() => {
              if (liveDialog.current === exactDialog) setBackground(true);
            }}
            onClose={() => closeDeclared(exactDialog)}
            onFinished={(completion) =>
              finishDeclared(exactDialog, completion === "verifiedExactNodeInstall")
            }
          />
        </Suspense>
      )}
      {legacy && planning && active && state.snapshotId && (
        <Suspense fallback={<p role="status">正在加载操作计划…</p>}>
          <OperationPlanDialog
            key={planning === "install" ? "install" : planning.installationId}
            snapshotRequestId={state.snapshotId}
            installationId={planning === "install" ? null : planning.installationId}
            initialAction={planning === "install" ? "install" : "bind"}
            initialBinding={
              planning === "install"
                ? undefined
                : {
                    strategy: planning.providerPackage.providerId === "brew" ? "managed" : "direct",
                    scope: "project",
                    projectPath: path,
                  }
            }
            projectReviewCurrent={() =>
              liveDialog.current === legacy && liveEntry.current === legacy.entry
            }
            projectReviewExpired={legacy.entry !== entry}
            onClose={() => {
              if (liveDialog.current !== legacy) return;
              liveDialog.current = undefined;
              setLegacy(undefined);
            }}
            onFinished={() => {
              onChanged();
              if (liveEntry.current === entry) void state.refresh();
            }}
          />
        </Suspense>
      )}
    </CheckFrame>
  );
}

function CheckFrame({
  title,
  state,
  selector,
  active = true,
  busy,
  dirty,
  needsReload,
  onRefresh,
  children,
}: Pick<CheckProps, "selector" | "active" | "busy" | "dirty" | "needsReload"> & {
  title: "Node" | "Python";
  onRefresh?: () => void;
  state: ReturnType<typeof useProjectEnvironment> | ReturnType<typeof usePythonProjectEnvironment>;
  children: ReactNode;
}) {
  return (
    <section
      className="project-environment"
      aria-label={title + " 项目环境核对"}
      aria-busy={state.loading}
    >
      <div className="project-env-heading">
        <div className="project-env-actions">
          <h2>项目环境</h2>
          {selector}
        </div>
        <div className="project-env-actions">
          <Button
            variant="outline"
            size="sm"
            onClick={onRefresh ?? (() => void state.refresh())}
            disabled={!active || state.loading || busy}
          >
            <RefreshCw size={14} aria-hidden="true" />
            刷新来源与声明
          </Button>
          {title === "Node" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void state.probe()}
              disabled={!active || state.loading || busy || !state.snapshotId}
            >
              <ScanLine size={14} aria-hidden="true" />
              验证受控上下文
            </Button>
          )}
          {state.loading && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void state.cancel()}
              disabled={state.cancelling}
            >
              {state.cancelling ? "等待取消完成…" : "取消项目核对"}
            </Button>
          )}
        </div>
      </div>
      {needsReload ? (
        <p className="project-env-warning">项目配置可能已变化，请重新读取后再操作。</p>
      ) : (
        dirty && (
          <p className="project-env-warning">
            草稿尚未保存。核对结果仅反映磁盘内容，绑定前请保存或重新读取。
          </p>
        )
      )}
      {state.error && (
        <p role="alert" className="project-env-warning">
          项目核对失败：{state.error}。保留的旧结果不能用于确认环境。
        </p>
      )}
      {state.loading && <p role="status">正在读取来源或核对项目…</p>}
      {children}
    </section>
  );
}
