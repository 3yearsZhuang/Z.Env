import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, ClipboardCheck, RefreshCw } from "lucide-react";
import { Button } from "./ui/button";
import { useModules } from "../lib/modules";
import type { Navigate } from "../lib/nav";

type Requirements = {
  state: "unspecified" | "supported" | "unknown" | "conflict";
  declarations: { file: string; version: string | null }[];
};
interface Report {
  projectDirectory: string;
  node: Requirements;
  python: Requirements;
  manifests: string[];
  locks: string[];
  ai: string[];
  containers: string[];
  unknown: string[];
  lockConflict: boolean;
}
interface Props {
  directory: string;
  active: boolean;
  dirty: boolean;
  navigate?: Navigate;
  openAi?: (path: string) => void;
  onPreferredTool?: (tool: "node" | "python" | undefined) => void;
}

// 这些线索只决定首次核对哪个工具，不表示本机已安装，也不触发扫描。
function preferredTool(r: Report) {
  const node = r.node.state !== "unspecified" || r.manifests.includes("package.json");
  const python =
    r.python.state !== "unspecified" ||
    r.manifests.some((file) => file === "pyproject.toml" || file === "requirements.txt");
  if (node === python) return undefined;
  return python ? "python" : "node";
}

function summary(label: string, requirements: Requirements) {
  if (requirements.state === "unspecified") return "";
  if (requirements.state === "conflict") return label + " 版本冲突";
  if (requirements.state === "unknown") return label + " 版本待确认";
  return [label, ...new Set(requirements.declarations.map((d) => d.version).filter(Boolean))].join(
    " ",
  );
}

function Notes({
  report: r,
  navigate,
  openAi,
}: Pick<Props, "navigate" | "openAi"> & { report: Report }) {
  const { enabled } = useModules();
  const versions = [
    ["Node.js", r.node],
    ["Python", r.python],
  ] as const;
  const settings = () => navigate?.("settings");
  return (
    <div className="project-evidence">
      {versions.map(([label, item]) =>
        item.state === "unspecified" ? null : (
          <div key={label}>
            <strong>{label}</strong>
            <p>
              {item.declarations.map((d) => d.file + " · " + (d.version ?? "无法解析")).join("，")}
              {item.state === "conflict" && <span> 声明冲突，请先核对版本要求。</span>}
            </p>
          </div>
        ),
      )}
      {!!r.manifests.length && (
        <div>
          <strong>项目文件</strong>
          <p>{r.manifests.join("、")}</p>
        </div>
      )}
      {!!r.locks.length && (
        <div>
          <strong>依赖锁</strong>
          <p>
            {r.locks.join("、")}
            {r.lockConflict && <span> 检测到多种 Node 包管理器，请确认项目使用哪一种。</span>}
          </p>
        </div>
      )}
      {!!r.ai.length && (
        <div>
          <strong>AI 配置</strong>
          <p>{r.ai.join("、")}</p>
          {(enabled.ai ? openAi : navigate) && (
            <Button
              variant="link"
              size="xs"
              onClick={() => (enabled.ai ? openAi?.(r.projectDirectory) : settings())}
            >
              {enabled.ai ? "查看 AI 配置" : "设置中启用 AI"}
            </Button>
          )}
        </div>
      )}
      {!!r.containers.length && (
        <div>
          <strong>容器配置</strong>
          <p>{r.containers.join("、")}</p>
          {navigate && (
            <Button
              variant="link"
              size="xs"
              onClick={() => (enabled.containers ? navigate("docker") : settings())}
            >
              {enabled.containers ? "查看本机容器" : "设置中启用容器"}
            </Button>
          )}
        </div>
      )}
      {!!r.unknown.length && (
        <div>
          <strong>未确认</strong>
          <p>{r.unknown.join("、")} 为链接、非常规文件或不可读。</p>
        </div>
      )}
      <p>
        仅核对项目根目录中的文件。AI 和容器配置只查看文件名。
        {enabled.development
          ? "点击「核对环境」可对照本机实例。"
          : "需要核对本机实例时，可在设置中启用开发环境。"}
      </p>
    </div>
  );
}

export default function ProjectReadiness({
  directory,
  active,
  dirty,
  navigate,
  openAi,
  onPreferredTool,
}: Props) {
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = active;
    if (active) {
      setReport(undefined);
      onPreferredTool?.(undefined);
      setError("");
      queueMicrotask(async () => {
        if (!current) return;
        try {
          const result = await invoke<Report>("project_readiness", { path: directory });
          if (result?.projectDirectory !== directory)
            throw new Error("项目目录已变化，请重新读取。");
          if (current) {
            onPreferredTool?.(preferredTool(result));
            setReport(result);
          }
        } catch (e) {
          if (current) setError(e instanceof Error ? e.message : String(e));
        }
      });
    }
    return () => {
      current = false;
    };
  }, [directory, retry, active, onPreferredTool]);
  const notes = report
    ? [
        summary("Node.js", report.node),
        summary("Python", report.python),
        report.lockConflict ? "多种锁文件" : report.locks.join("、"),
        report.ai.length && "AI 配置",
        report.containers.length && "容器配置",
        report.unknown.length && "部分文件未确认",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const warn =
    report &&
    (report.unknown.length > 0 ||
      report.lockConflict ||
      [report.node, report.python].some((r) => r.state === "conflict" || r.state === "unknown"));
  return (
    <div className="project-readiness">
      <details>
        <summary>
          <ClipboardCheck size={16} aria-hidden="true" />
          <strong>项目体检</strong>
          <span className={warn || error ? "needs-review" : ""}>
            {error
              ? "读取失败"
              : report
                ? notes || report.manifests.join("、") || "未发现支持的声明"
                : "正在读取声明…"}
            {dirty ? " · 仅显示磁盘内容" : ""}
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        {report && <Notes report={report} navigate={navigate} openAi={openAi} />}
      </details>
      <Button
        className="project-reread"
        size="icon-xs"
        variant="ghost"
        title="重新体检"
        aria-label="重新体检"
        onClick={() => setRetry((n) => n + 1)}
        disabled={!report && !error}
      >
        <RefreshCw size={14} aria-hidden="true" />
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
