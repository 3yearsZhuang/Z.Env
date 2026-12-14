import type { Domain, Finding, ReadinessReport, Runtime } from "../api/projectReadiness";

export const domainName: Record<Domain, string> = {
  node: "Node.js",
  python: "Python",
  dependencies: "项目依赖",
  ai: "AI 配置",
  containers: "容器配置",
};

export const statusName: Record<Finding["status"], string> = {
  undeclared: "未声明",
  pending: "待核对",
  conflict: "有冲突",
  unknown: "待确认",
  skipped: "未采集",
};

export const relevant = (item: Finding) =>
  item.evidence.length > 0 || item.nextAction === "reviewFiles";

export function preferredTool(report: ReadinessReport): Runtime | undefined {
  const runtimes = report.domains.filter(
    (d) => (d.domain === "node" || d.domain === "python") && relevant(d),
  );
  if (runtimes.length === 1) return runtimes[0].domain === "python" ? "python" : "node";
}

export function headline(item: Finding) {
  if (item.domain === "node" || item.domain === "python") {
    const name = domainName[item.domain];
    return (
      name +
      " " +
      (item.status === "conflict"
        ? "版本冲突"
        : item.status === "unknown"
          ? "版本待确认"
          : item.required)
    );
  }
  if (item.domain === "dependencies")
    return item.status === "conflict" ? "多种锁文件" : item.required;
  return domainName[item.domain];
}

// 预览只说明复用条件和影响范围。它不创建可执行步骤或申请任何授权。
export function preparation(item: Finding) {
  if (item.status === "skipped")
    return {
      scope: "已跳过",
      note: "模块已停用。保留项目文件，启用后再核对。",
    };
  if (item.nextAction === "reviewFiles")
    return {
      scope: "先核对文件",
      note: item.observed + "。请先核对下列文件，再重新预览。",
    };
  const advice = {
    node: "先核对本机实例，匹配时可复用。安装工具、写入项目版本都需要另行确认。",
    python: "先核对本机实例和虚拟环境。安装解释器、写入项目版本都需要另行确认。",
    dependencies:
      item.evidence.includes("package-lock.json") && item.evidence.includes("package.json")
        ? "核对项目的直接依赖。首次下载、安装需单独确认，保留已有依赖目录。"
        : "按清单和锁文件核对依赖。下载、安装和运行仓库脚本需要分别确认。",
    ai: "先审阅配置。写入客户端配置、启动 MCP 服务需要另行确认。",
    containers: "先核对引擎、端口和数据卷。拉取镜像、构建或启动服务需要另行确认。",
  };
  return { scope: item.scope, note: advice[item.domain] };
}
