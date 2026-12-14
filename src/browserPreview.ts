// 仅用于 Vite 浏览器开发。复用契约样本，未列出的命令（包括所有系统写操作）一律拒绝。
import moduleDefinitions from "./data/modules.json";
import { allModules, type Selection } from "./lib/modules";
import { mockIPC } from "@tauri-apps/api/mocks";
import { version } from "../package.json";
import node from "../fixtures/inventory/contract-v1.json";
import python from "../fixtures/python-inventory/contract-v1.json";
import catalog from "../fixtures/tool-catalog/contract-v1.json";
import project from "../fixtures/project-environment/contract-v1.json";
import pythonProject from "../fixtures/project-environment/python-project-v1.json";
import packages from "./data/packages.json";
import { sample } from "./lib/resourceHistory";
import { demoReadiness } from "./lib/projectReadinessPreview";
import { demoWorkspace, demoPreview } from "./lib/aiWorkspacePreview";
import type { SystemStats } from "./api";
import type { PlanRequestV2 } from "./api/operationPlanV2";
import type { DockerInventory, ContainerRef } from "./api/docker";

const demoDocker: DockerInventory = {
  context: "desktop-linux",
  engineKey: "d".repeat(64),
  canManage: false,
  overrideSource: null,
  containers: [
    [
      "workbench",
      "api",
      "workbench-api:dev",
      "running",
      "Up 3 hours (healthy)",
      "127.0.0.1:8080->80/tcp",
    ],
    [
      "workbench",
      "postgres",
      "postgres:16-alpine",
      "running",
      "Up 3 hours (healthy)",
      "0.0.0.0:5432->5432/tcp, [::]:5432->5432/tcp",
    ],
    ["workbench", "redis", "redis:7-alpine", "running", "Up 3 hours", "6379/tcp"],
    ["workbench", "worker", "workbench-worker:dev", "exited", "Exited (1) 10 minutes ago", ""],
    [
      "",
      "mailpit",
      "axllent/mailpit:latest",
      "running",
      "Up 2 hours",
      "127.0.0.1:8025->8025/tcp, 127.0.0.1:1025->1025/tcp",
    ],
    ["", "nginx", "nginx:alpine", "exited", "Exited (0) 2 hours ago", ""],
  ].map(([project, service, image, state, status, ports], i) => ({
    id: (i + 1).toString().repeat(64),
    name: project ? project + "-" + service + "-1" : service,
    service: project ? service : "",
    project,
    image,
    state,
    status,
    ports,
  })),
};

const series = [
  16, 19, 17, 14, 19, 22, 38, 26, 15, 13, 16, 21, 17, 25, 32, 23, 26, 14, 17, 13, 12, 18, 16, 22,
  35, 27, 21, 23, 18, 15, 18, 24, 19, 15, 14, 21, 25, 17, 12, 16, 19, 17,
];
function stats(i: number): SystemStats {
  const cpuUsage = series[i % series.length] + 0.4;
  const memoryUsedGb = 10.8 + Math.sin(i / 8) * 0.4;
  return {
    cpuUsage,
    cpuCores: 10,
    cpuBrand: "Apple M4",
    memoryTotalGb: 16,
    memoryUsedGb,
    memoryPercent: (memoryUsedGb / 16) * 100,
    memories: [],
    storage: [],
    disks: [
      { name: "Macintosh HD", model: "Apple SSD", availableGb: 204, totalGb: 494, percent: 58.7 },
    ],
    gpus: [{ name: "Apple M4", vram: null }],
    battery: { charging: false, percent: 86 },
    interfaces: [
      {
        name: "en0",
        rxRate: cpuUsage ** 2 * 6144,
        txRate: series[(i + 3) % series.length] * 11000,
        totalRx: 0,
        totalTx: 0,
      },
    ],
    hostName: "MacBook Pro",
    osName: "macOS",
  };
}

const projects = ["zenv-desktop", "web-console", "data-tools", "api-server", "docs-site"].map(
  (name, i) => ({
    name,
    path: `/Users/demo/Developer/${name}`,
    hasMiseToml: i % 2 === 0,
    tools: [["node", "rust"], ["node"], ["python"], ["go"], ["node"]][i],
    missingTools: [],
  }),
);
const home = "/Users/demo";
const requirements: Record<string, string> = {
  node: "22",
  rust: "stable",
  python: "3.13",
  go: "1.24",
};
const mise = "2026.10.2";
const now = Date.now();
const reads: Record<string, unknown> = {
  "plugin:app|version": version,
  "plugin:autostart|is_enabled": false,
  "plugin:dialog|message": false,
  operation_list: [],
  operation_bindings: [],
  python_bindings: [],
  check_mise: { installed: true, version: mise },
  get_env_info: {
    mise_version: mise,
    git_version: "git version 2.53.0",
    os: { name: "macOS", version: "26.3", arch: "arm64" },
    pkg: [{ name: "brew", available: true, version: "Homebrew 5.0.3" }],
  },
  tool_catalog: catalog[0],
  package_catalog: packages,
  discover_projects: projects,
  detect_tool_sources: [],
  detect_system_installed: [],
  detect_system_versions: [],
  list_tools: [
    {
      name: "node",
      versions: [{ version: "22.11.0", installed: true }],
      active_versions: ["22.11.0"],
    },
  ],
  list_remote_versions: ["22.23.2", "22.11.0", "20.20.2"],
  env_center_conflict_count: 0,
  env_center_list: {
    revision: "demo",
    exists: true,
    configPath: home + "/.config/mise/config.toml",
    entries: [
      { key: "NODE_ENV", value: "development", kind: "simple" },
      { key: "EDITOR", value: "code", kind: "simple" },
    ],
    conflicts: [],
    systemEnv: [
      { key: "SHELL", value: "/bin/zsh" },
      { key: "HOME", value: home },
    ],
  },
  doctor_run: [
    { id: "mise", title: "mise 版本", detail: mise, level: "ok", fixable: false },
    {
      id: "shell",
      title: "Shell 集成",
      detail: "已找到 mise activate",
      level: "ok",
      fixable: false,
    },
  ],
  service_list: {
    services: ["postgresql@16", "redis", "nginx"].map((name, i) => ({
      name,
      manager: "brew",
      state: i < 2 ? "started" : "stopped",
      pid: i < 2 ? 1378 + i : null,
    })),
    notes: [],
  },
  cache_list: ["brew", "mise", "npm", "pip", "uv"].map((id, i) => ({
    id,
    name: id,
    exists: true,
    path: home + "/Library/Caches/" + id,
    sizeBytes: [1782, 344, 1156, 89, 15][i] * 1024 ** 2,
    cleanable: true,
    approx: false,
  })),
  runtime_overview: {
    engines: [
      {
        id: "docker",
        name: "Docker",
        kind: "docker",
        present: true,
        state: "running",
        version: "28.4.0",
        detail: "Docker Desktop",
      },
    ],
    contexts: [
      {
        name: "desktop-linux",
        endpoint: "unix:///var/run/docker.sock",
        current: true,
        error: null,
      },
    ],
    machines: [],
    storage: [],
    notes: [],
  },
  history_list: [
    { time: Math.floor(now / 1000) - 1800, kind: "install", detail: "node@22.11.0" },
    { time: Math.floor(now / 1000) - 86400, kind: "service", detail: "redis" },
  ],
};

function pythonBindingExample({ subject, request }: PlanRequestV2) {
  const { intent, snapshotRequestId } = request;
  const item = python.installations[0];
  if (
    subject.toolId !== "python" ||
    intent.action !== "bind" ||
    intent.installationId !== item.installationId ||
    intent.binding?.scope !== "project" ||
    intent.binding.strategy !== "direct"
  )
    return;
  const path = intent.binding.projectPath;
  const project = projects.find((entry) => entry.path + "/mise.toml" === path);
  if (!project || !path) return;
  const createdAt = Date.now();
  return {
    schemaVersion: 2,
    subject,
    stepGraph: [],
    plan: {
      schemaVersion: 1,
      toolId: "python",
      planId: "preview-python-bind",
      createdAt,
      expiresAt: createdAt + 120000,
      snapshotGeneration: "1",
      snapshotRequestId,
      action: "bind",
      target: {
        installationId: item.installationId,
        locator: item.locator,
        providerPackage: item.providerPackage,
      },
      capability: {
        canPreview: true,
        canExecute: false,
        reason: "这是示例配置差异，浏览器不会写入项目。",
      },
      configurationDiff: [
        {
          path,
          field: "tools.python",
          before: project.tools.includes("python") ? requirements.python : null,
          after: item.version,
        },
      ],
      configuration: {
        path,
        exists: project.hasMiseToml,
        canonicalPath: path,
        sha256: null,
      },
      versionPromise: "Python " + item.version,
      configurationChange: "只更新当前项目的 Python 版本",
      permission: "只读预览",
      rollback: "未执行写入",
      steps: [],
      impact: [],
    },
  };
}

export function startBrowserPreview() {
  const key = "zenv-preview:modules";
  let selected: { revision: number; enabled: Selection } = { revision: 0, enabled: allModules };
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) selected = JSON.parse(saved);
  } catch {
    /* 本标签页仍可使用 */
  }
  const catalog = () => ({
    schemaVersion: 1,
    platform: "browser",
    modules: moduleDefinitions,
    ...selected,
    firstRun: selected.revision === 0 && new URLSearchParams(location.search).has("welcome"),
  });
  let tick = 150;
  mockIPC(
    (command, payload) => {
      const args = payload as Record<string, unknown>;
      if (command === "module_catalog") return catalog();
      if (command === "module_save") {
        if (args.revision !== selected.revision) throw new Error("示例设置已变化，请刷新预览。");
        selected = { revision: selected.revision + 1, enabled: args.enabled as Selection };
        try {
          sessionStorage.setItem(key, JSON.stringify(selected));
        } catch {
          /* 仅在内存中预览 */
        }
        return catalog();
      }
      if (!selected.enabled.containers && command === "doctor_run")
        return [
          ...(reads.doctor_run as unknown[]),
          {
            id: "container-runtime",
            level: "skipped",
            title: "容器运行时",
            detail: "容器管理已停用，未检查引擎和上下文。",
            hint: "",
            fixable: false,
          },
        ];
      if (command === "docker_containers") return demoDocker;
      if (command === "docker_container_logs" || command === "docker_container_stats") {
        const target = args.target as ContainerRef;
        const row = demoDocker.containers.find((c) => c.id === target.id && c.name === target.name);
        if (!row || target.engineKey !== demoDocker.engineKey) throw new Error("示例容器未找到。");
        if (command === "docker_container_stats")
          return {
            id: row.id,
            cpu: "1.25%",
            memory: "128 MiB / 4 GiB",
            network: "1.8 MB / 2.5 MB",
            disk: "32 kB / 104 kB",
            pids: "12",
          };
        const messages =
          row.state === "exited"
            ? [row.name + " starting…", "checking dependencies", "process exited"]
            : [
                row.name + " starting…",
                "loading configuration",
                "service ready",
                "health check passed",
                "health check passed",
              ];
        return {
          id: row.id,
          lines: messages.map(
            (line, i) => new Date(now - (messages.length - i) * 10000).toISOString() + " " + line,
          ),
        };
      }
      if (command === "system_stats") return stats(tick++);
      if (command === "operation_plan_v2") {
        const example = pythonBindingExample(args.request as PlanRequestV2);
        if (example) return example;
      }
      if (command === "ai_workspace_load") return demoWorkspace(String(args.project));
      if (command === "ai_workspace_preview")
        return demoPreview(args.request as Parameters<typeof demoPreview>[0]);
      if (command === "inventory_snapshot") {
        const data = args.toolId === "python" ? python : node.expectedSnapshot;
        return {
          ...data,
          requestId: args.requestId,
          observedAt: now,
          providers: data.providers.map((p) => ({ ...p, observedAt: now })),
        };
      }
      if (command === "project_readiness") {
        const entry = projects.find((p) => p.path === args.path);
        if (!entry) throw new Error("请选择示例项目。");
        return demoReadiness(entry, requirements, selected.enabled);
      }
      if (command === "project_launch_plan" && selected.enabled.development) {
        const entry = projects.find((p) => p.path === args.path);
        if (!entry) throw new Error("请选择示例项目。");
        return {
          projectDirectory: entry.path,
          targets: ["terminal", "vsCode", "cursor"],
          baseline: { kind: "commit", branch: "main", oid: "4f8a21ca".repeat(5) },
          permit: null,
        };
      }
      if (command === "project_npm_plan" && selected.enabled.development) {
        const entry = projects.find((p) => p.path === args.path && p.tools.includes("node"));
        if (!entry) throw new Error("请选择 npm 示例项目。");
        const drift = entry.name === "web-console";
        return {
          projectDirectory: entry.path,
          packageCount: 42,
          packagesWithHooks: 1,
          hooks: ["prepare"],
          direct: [
            { name: "react", locked: "19.1.0", installed: "19.1.0" },
            { name: "vite", locked: "7.3.7", installed: drift ? "7.2.1" : "7.3.7" },
          ],
          decision: { kind: drift ? "preserve" : "matched" },
        };
      }
      if (command === "read_project_config") {
        const path = String(args.path).replace(/\/mise\.toml$/, "");
        const entry = projects.find((p) => p.path === path);
        if (!entry) throw new Error("浏览器预览仅支持列表中的示例项目。");
        const tools = entry.tools.map((name) => `${name} = "${requirements[name]}"`).join("\n");
        const env = entry.tools.includes("node") ? '\n[env]\nNODE_ENV = "development"\n' : "";
        const content = entry.hasMiseToml ? `[tools]\n${tools}\n${env}` : "";
        return { path: path + "/mise.toml", content, original: entry.hasMiseToml ? content : null };
      }
      if (command === "python_project_environment") {
        const request = args.request as {
          path: string;
          requestId: string;
          snapshotRequestId: string;
        };
        const entry = projects.find((p) => p.path === request.path);
        if (!entry) throw new Error("浏览器预览仅支持列表中的示例项目。");
        const configured = entry.hasMiseToml && entry.tools.includes("python");
        const path = entry.path + "/mise.toml";
        const base = python.installations[0];
        return {
          ...pythonProject,
          requestId: request.requestId,
          snapshotRequestId: request.snapshotRequestId,
          projectDirectory: entry.path,
          observedAt: now,
          declarations: configured
            ? pythonProject.declarations.map((d) => ({
                ...d,
                path: d.path.replace("/fixture/project", entry.path),
              }))
            : [],
          files: configured
            ? pythonProject.files.map((f) => {
                const name = f.path.replace("/fixture/project", entry.path);
                return { ...f, path: name, canonicalPath: name };
              })
            : [],
          selection: configured
            ? { ...pythonProject.selection, path }
            : { kind: "none", path: null, requirement: null, reason: null },
          requirementState: configured ? "supported" : "unspecified",
          candidates: python.installations.map((i) => ({
            installationId: i.installationId,
            locator: i.locator,
            version: i.version,
            providerId: i.providerPackage.providerId,
            usable: i.health === "healthy",
            requirementMatch:
              !configured || !i.version
                ? "unknown"
                : i.version.startsWith("3.13.")
                  ? "satisfied"
                  : "mismatch",
            reason: i.health === "healthy" ? null : "PATH 记录只作观测，不能作为项目绑定目标",
          })),
          virtualEnvironment: configured
            ? {
                state: "linked",
                baseExecutable: base.canonicalExecutablePath,
                providerId: base.providerPackage.providerId,
                version: base.version,
                requirementMatch: "satisfied",
              }
            : { state: "absent" },
        };
      }
      if (command === "project_environment") {
        const request = args.request as typeof project.request;
        const dir = request.path.replace(/\/mise\.toml$/, "");
        const entry = projects.find((p) => p.path === dir);
        if (!entry?.hasMiseToml || !entry.tools.includes("node"))
          throw new Error("浏览器预览仅为含 Node 配置的示例项目提供环境报告。");
        const path = dir + "/mise.toml";
        return {
          ...project.report,
          requestId: request.requestId,
          snapshotRequestId: request.snapshotRequestId,
          projectDirectory: dir,
          configurationPath: path,
          declarations: project.report.declarations.map((d) => ({ ...d, path })),
          files: project.report.files.map((file) => ({ ...file, path, canonicalPath: path })),
          selection: { ...project.report.selection, path },
          observedAt: now,
        };
      }
      if (Object.prototype.hasOwnProperty.call(reads, command)) return reads[command];
      throw new Error("此操作需要在 Z.Env 桌面应用中完成。");
    },
    { shouldMockEvents: true },
  );
  return Array.from({ length: tick }, (_, i) => sample(stats(i), now - (tick - i) * 2000));
}
