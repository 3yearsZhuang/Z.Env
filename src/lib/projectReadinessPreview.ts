import { moduleFor, type Finding, type ReadinessReport } from "../api/projectReadiness";
import type { Selection } from "./modules";

// 仅在开发预览中构造固定项目线索，桌面端使用原生体检结果。
export function demoReadiness(
  project: { path: string; tools: string[]; hasMiseToml: boolean },
  versions: Record<string, string>,
  enabled: Selection,
): ReadinessReport {
  const node = project.tools.includes("node");
  const python = project.tools.includes("python");
  const manifest = python ? "pyproject.toml" : node ? "package.json" : "go.mod";
  const lock = python
    ? "uv.lock"
    : node
      ? project.path.endsWith("docs-site")
        ? "pnpm-lock.yaml"
        : "package-lock.json"
      : "go.sum";
  function runtime(domain: "node" | "python"): Finding {
    const present = project.tools.includes(domain);
    const declared = present && project.hasMiseToml;
    return {
      domain,
      scope: "本机工具与项目版本",
      required: declared ? versions[domain] : "未指定版本",
      observed: declared ? "已解析声明，未核对本机版本" : "发现项目文件，未核对本机版本",
      status: "pending",
      evidence: declared ? ["mise.toml · " + versions[domain]] : present ? [manifest, lock] : [],
      nextAction: "checkVersion",
    };
  }
  const findings: Finding[] = [
    runtime("node"),
    runtime("python"),
    {
      domain: "dependencies",
      scope: "项目目录",
      required: lock,
      observed: "已找到锁文件，未核对依赖安装状态",
      status: "pending",
      evidence: [manifest, lock],
      nextAction: "reviewDependencies",
    },
    {
      domain: "ai",
      scope: "项目与 AI 客户端",
      required: "项目指令、MCP 配置",
      observed: "仅识别文件名，未读取内容或凭据",
      status: "pending",
      evidence: node ? ["AGENTS.md", ".mcp.json"] : [],
      nextAction: "openAi",
    },
    {
      domain: "containers",
      scope: "本机容器引擎",
      required: "Docker Compose",
      observed: "仅识别文件名，未连接引擎",
      status: "pending",
      evidence: node ? ["compose.yaml"] : [],
      nextAction: "openContainers",
    },
  ];
  for (const item of findings) {
    if (!item.evidence.length) {
      item.required = "未声明";
      item.observed = "未发现支持的文件";
      item.status = "undeclared";
      item.nextAction = "none";
    }
    if (!enabled[moduleFor(item.domain)]) {
      item.status = "skipped";
      item.observed = "模块已停用，未采集本机信息";
      item.nextAction = item.evidence.length ? "enableModule" : "none";
    }
  }
  return { projectDirectory: project.path, domains: findings };
}
