import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ClipboardCheck, RefreshCw } from "lucide-react";
import {
  readProjectReadiness,
  type Finding,
  type ReadinessReport,
  type Runtime,
} from "../api/projectReadiness";
import { domainName, headline, preferredTool, relevant, statusName } from "../lib/projectReadiness";
import { useModules } from "../lib/modules";
import type { Navigate } from "../lib/nav";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTrigger } from "./ui/dialog";
import ProjectPreparation from "./ProjectPreparation";
import ProjectComposeReview, { type ComposeReview } from "./ProjectComposeReview";
import {
  checkProjectServices,
  isComposeFile,
  type ComposeFile,
  ProjectServiceError,
} from "../api/projectServices";
import ProjectNpmReview from "./ProjectNpmReview";
import "./ProjectReadiness.css";

interface Props {
  directory: string;
  active: boolean;
  dirty: boolean;
  busy?: boolean;
  navigate?: Navigate;
  openAi?: (path: string) => void;
  onPreferredTool?: (tool: Runtime | undefined) => void;
  onCheck?: (tool: Runtime) => void;
  onLaunch?: () => void;
}

function NextStep({
  item,
  directory,
  navigate,
  openAi,
  onCheck,
  busy,
  openNpm,
  openCompose,
  leave,
}: Pick<Props, "directory" | "navigate" | "openAi" | "onCheck" | "busy"> & {
  item: Finding;
  openNpm: () => void;
  openCompose?: (file: ComposeFile, trigger: HTMLButtonElement) => void;
  leave?: (jump: () => void) => void;
}) {
  const { domain, nextAction } = item;
  const button = (title: string, onClick: () => void) => (
    <Button
      variant="link"
      size="xs"
      disabled={busy}
      onClick={() => (leave ? leave(onClick) : onClick())}
    >
      {title}
    </Button>
  );
  switch (nextAction) {
    case "enableModule": {
      const module = domain === "ai" ? "AI" : domain === "containers" ? "容器" : "开发环境";
      return navigate && button("设置中启用" + module, () => navigate("settings"));
    }
    case "checkVersion":
      return (
        onCheck &&
        (domain === "python" || domain === "node") &&
        button("核对 " + domainName[domain], () => onCheck(domain))
      );
    case "openAi":
      return openAi && button("查看 AI 配置", () => openAi(directory));
    case "openContainers": {
      const files = item.evidence.filter(isComposeFile);
      return (
        <div className="compose-actions">
          {openCompose && files.length === 1 && (
            <Button
              variant="link"
              size="xs"
              disabled={busy}
              onClick={(event) => openCompose(files[0], event.currentTarget)}
            >
              核对 Compose 服务
            </Button>
          )}
          {openCompose && files.length > 1 && <span>多个 Compose 文件，无法单独核对</span>}
          {navigate && button("查看本机容器", () => navigate("docker"))}
        </div>
      );
    }
    case "reviewDependencies":
      if (item.evidence.includes("package.json") && item.evidence.includes("package-lock.json"))
        return (
          <Button variant="link" size="xs" disabled={busy} onClick={openNpm}>
            核对 npm 依赖
          </Button>
        );
      if (leave) return null;
      return <span>按清单核对依赖</span>;
    case "reviewFiles":
      return <span>先核对文件</span>;
    case "none":
      return null;
  }
}

const needsReview = (item: Finding) => item.status === "conflict" || item.status === "unknown";

function Findings({
  report,
  ...props
}: Props & {
  report: ReadinessReport;
  openNpm: () => void;
  openCompose?: (file: ComposeFile, trigger: HTMLButtonElement) => void;
}) {
  const found = report.domains.filter(relevant);
  const absent = report.domains.filter((item) => !relevant(item));
  return (
    <div className="project-evidence">
      {found.length > 0 && (
        <ul aria-label="项目就绪情况">
          {found.map((item) => (
            <li key={item.domain}>
              <div className="finding-title">
                <strong>{domainName[item.domain]}</strong>
                <Badge variant={needsReview(item) ? "warning" : "muted"}>
                  {statusName[item.status]}
                </Badge>
              </div>
              <div className="finding-detail">
                <p>
                  <span>需求</span>
                  {item.required}
                </p>
                <p>
                  <span>观察</span>
                  {item.observed}
                </p>
                <p>
                  <span>依据</span>
                  <code>{item.evidence.join("、") || "没有可用文件"}</code>
                </p>
              </div>
              <div className="finding-next">
                <NextStep item={item} {...props} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {absent.length > 0 && (
        <p>
          未发现相关声明 ·{" "}
          {absent
            .map(
              (item) =>
                domainName[item.domain] + (item.status === "skipped" ? "（本机未采集）" : ""),
            )
            .join("、")}
        </p>
      )}
      <p>体检只读取项目声明。AI 和容器配置只识别文件名；核对本机版本或容器线索需要另行点击。</p>
    </div>
  );
}

export default function ProjectReadiness(props: Props) {
  const { directory, active, dirty, busy, onPreferredTool } = props;
  const { enabled, preview: demo, catalog } = useModules();
  const [report, setReport] = useState<ReadinessReport>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [preview, setPreview] = useState(false);
  const [compose, setCompose] = useState<ComposeReview>();
  const [npm, setNpm] = useState<"direct" | "summary">();
  const [npmResult, setNpmResult] = useState<string>();
  const [running, setRunning] = useState(false);
  const afterClose = useRef<(() => void) | null>(null);
  const visit = useRef<symbol | undefined>(undefined);
  const renderedVisit = visit.current;
  const readEpoch = useRef(Symbol());
  const renderedRead = readEpoch.current;
  const queuedLaunch = useRef<{ visit: symbol; run: () => boolean } | undefined>(undefined);
  const launchScope = useMemo(
    () => ({
      directory,
      active,
      busy,
      report,
      error,
      revision: catalog?.revision,
      launch: props.onLaunch,
    }),
    [directory, active, busy, report, error, catalog?.revision, props.onLaunch],
  );
  const liveLaunch = useRef<typeof launchScope | undefined>(undefined);
  useLayoutEffect(() => {
    liveLaunch.current = launchScope;
    return () => {
      liveLaunch.current = undefined;
    };
  }, [launchScope]);

  function enterPreview() {
    if (!visit.current) visit.current = Symbol();
    setPreview(true);
  }

  function handoffToLaunch() {
    const toLaunch = launchScope.launch;
    const stillCurrent = () =>
      liveLaunch.current === launchScope &&
      visit.current === renderedVisit &&
      readEpoch.current === renderedRead &&
      active &&
      !busy &&
      enabled.development &&
      report?.projectDirectory === directory &&
      !error;
    if (
      !preview ||
      !renderedVisit ||
      !toLaunch ||
      !stillCurrent() ||
      afterClose.current ||
      queuedLaunch.current
    )
      return;
    queuedLaunch.current = {
      visit: renderedVisit,
      run: () => {
        if (!stillCurrent()) return false;
        visit.current = undefined;
        toLaunch();
        return true;
      },
    };
    setPreview(false);
  }

  const canCompose =
    active &&
    enabled.containers &&
    !demo &&
    (catalog?.platform === "macos" || catalog?.platform === "linux") &&
    report?.projectDirectory === directory;
  const showCompose = canCompose && compose?.directory === directory;

  function leave(jump: () => void) {
    if (queuedLaunch.current) return;
    afterClose.current = jump;
    setCompose(undefined);
    setPreview(false);
  }

  // 只在点击时发起一次查询。关闭、重新核对、切换项目或停用模块后，旧响应不能替换新结果。
  function inspectCompose(file: ComposeFile, from: ComposeReview["from"]) {
    if (!canCompose || busy) return;
    const request: ComposeReview = { directory, file, from };
    setCompose(request);
    enterPreview();
    const settle = (result: ComposeReview["result"]) =>
      setCompose((previous) => (previous === request ? { ...request, result } : previous));
    void checkProjectServices(directory, file).then(settle, (error: unknown) =>
      settle(error instanceof ProjectServiceError ? error : new ProjectServiceError("unavailable")),
    );
  }

  useEffect(() => {
    if (compose && !showCompose) {
      setCompose(undefined);
      setPreview(false);
    }
  }, [compose, showCompose]);
  useEffect(() => {
    let current = active;
    if (active) {
      setReport(undefined);
      onPreferredTool?.(undefined);
      setError("");
      queueMicrotask(async () => {
        if (!current) return;
        try {
          const result = await readProjectReadiness(directory, enabled);
          if (current) {
            onPreferredTool?.(preferredTool(result));
            setReport(result);
          }
        } catch (e) {
          if (current) setError(e instanceof Error ? e.message : String(e));
        }
      });
    } else {
      setPreview(false);
      setNpm(undefined);
      setRunning(false);
    }
    return () => {
      current = false;
    };
  }, [directory, retry, active, enabled, onPreferredTool]);

  function refresh() {
    readEpoch.current = Symbol();
    queuedLaunch.current = undefined;
    setNpmResult(undefined);
    setReport(undefined);
    setError("");
    setRetry((n) => n + 1);
  }
  const notes = report?.domains.filter(relevant).map(headline).join(" · ");
  const reviewNpm = npm && enabled.development;
  const warn = error || report?.domains.some(needsReview);
  return (
    <div className="project-readiness">
      <details>
        <summary>
          <ClipboardCheck size={16} aria-hidden="true" />
          <strong>项目体检</strong>
          <span className={warn ? "needs-review" : ""}>
            {error ? "读取失败" : report ? notes || "未发现支持的声明" : "正在读取声明…"}
            {dirty ? " · 仅显示磁盘内容" : ""}
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        {report && (
          <Findings
            report={report}
            {...props}
            openCompose={
              canCompose
                ? (file, trigger) => {
                    afterClose.current = () => trigger.focus();
                    inspectCompose(file, "direct");
                  }
                : undefined
            }
            openNpm={() => {
              setNpm("direct");
              enterPreview();
            }}
          />
        )}
      </details>
      <div className="project-readiness-actions">
        <Button
          size="icon-xs"
          variant="ghost"
          title="重新体检"
          aria-label="重新体检"
          onClick={refresh}
          disabled={busy || (!report && !error)}
        >
          <RefreshCw size={14} aria-hidden="true" />
        </Button>
        <Dialog
          open={preview && (!compose || showCompose)}
          onOpenChange={(open) => {
            if (running) return;
            setCompose(undefined);
            setNpm(undefined);
            visit.current = undefined;
            queuedLaunch.current = undefined;
            if (open) {
              refresh();
              enterPreview();
            } else setPreview(false);
          }}
        >
          <DialogTrigger asChild>
            <Button size="sm" variant="outline" disabled={busy || (!preview && !report)}>
              准备开发
            </Button>
          </DialogTrigger>
          <DialogContent
            className="project-preparation w-[600px]"
            showClose={!running}
            onCloseAutoFocus={(event) => {
              const handoff = queuedLaunch.current;
              if (handoff?.visit === renderedVisit && handoff) {
                queuedLaunch.current = undefined;
                if (handoff.run()) event.preventDefault();
                return;
              }
              if (afterClose.current) {
                event.preventDefault();
                afterClose.current();
                afterClose.current = null;
              }
            }}
          >
            {showCompose && compose ? (
              <ProjectComposeReview
                review={compose}
                retry={busy ? undefined : () => inspectCompose(compose.file, compose.from)}
                back={compose.from === "summary" ? () => setCompose(undefined) : undefined}
                open={
                  props.navigate && !busy
                    ? (target) => leave(() => props.navigate?.(target))
                    : undefined
                }
                refresh={
                  busy
                    ? undefined
                    : () => {
                        // 回到只读准备清单，重新读取文件名。再次查询 Docker 仍须用户点击。
                        afterClose.current = null;
                        setCompose(undefined);
                        refresh();
                      }
                }
              />
            ) : reviewNpm ? (
              <ProjectNpmReview
                key={directory}
                directory={directory}
                dirty={dirty}
                running={running}
                setRunning={setRunning}
                back={
                  npm === "summary"
                    ? (result) => {
                        setNpm(undefined);
                        refresh();
                        setNpmResult(result);
                      }
                    : undefined
                }
              />
            ) : (
              <ProjectPreparation
                directory={directory}
                dirty={dirty}
                report={report}
                npmResult={npmResult}
                onLaunch={
                  props.onLaunch &&
                  enabled.development &&
                  !busy &&
                  report?.projectDirectory === directory &&
                  !error
                    ? handoffToLaunch
                    : undefined
                }
                error={error}
                refresh={refresh}
                action={(item) => (
                  <NextStep
                    item={item}
                    {...props}
                    openNpm={() => setNpm("summary")}
                    openCompose={canCompose ? (file) => inspectCompose(file, "summary") : undefined}
                    leave={leave}
                  />
                )}
              />
            )}
          </DialogContent>
        </Dialog>
      </div>
      {error && !preview && <p role="alert">{error}</p>}
    </div>
  );
}
