// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { allModules, Modules } from "../lib/modules";
import type { ReadinessReport } from "../api/projectReadiness";
import ProjectsView from "./ProjectsView";
import ProjectReadiness from "./ProjectReadiness";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./TomlEditor", () => ({ default: () => <div>编辑器</div> }));
vi.mock("./PresetLibrary", () => ({ default: () => null }));

const directory = "/work/项目";
const report: ReadinessReport = {
  projectDirectory: directory,
  domains: [
    {
      domain: "node",
      scope: "本机工具与项目版本",
      required: "未指定版本",
      observed: "未发现版本声明",
      status: "undeclared",
      evidence: [],
      nextAction: "none",
    },
    {
      domain: "python",
      scope: "本机工具与项目版本",
      required: "3.13",
      observed: "未核对本机版本",
      status: "pending",
      evidence: [".python-version · 3.13"],
      nextAction: "checkVersion",
    },
    {
      domain: "dependencies",
      scope: "项目目录",
      required: "uv.lock",
      observed: "未核对依赖安装状态",
      status: "pending",
      evidence: ["pyproject.toml", "uv.lock"],
      nextAction: "reviewDependencies",
    },
    {
      domain: "ai",
      scope: "项目与 AI 客户端",
      required: "项目 AI 配置",
      observed: "仅识别文件名",
      status: "pending",
      evidence: [".mcp.json"],
      nextAction: "openAi",
    },
    {
      domain: "containers",
      scope: "本机容器引擎",
      required: "项目容器配置",
      observed: "未连接引擎",
      status: "pending",
      evidence: ["compose.yaml"],
      nextAction: "openContainers",
    },
  ],
};
const aiOnlyReport: ReadinessReport = {
  ...report,
  domains: report.domains.map((d) =>
    d.domain === "ai"
      ? d
      : {
          ...d,
          status: "skipped",
          observed: "模块已停用，未采集本机信息",
          nextAction: d.evidence.length ? "enableModule" : "none",
        },
  ),
};
let currentReport: ReadinessReport;
const commands = () => vi.mocked(invoke).mock.calls.map(([command]) => command);
const openRequest = { path: directory };

vi.mock("./AiWorkspace", () => ({
  default: ({ project }: { project: string }) => <p>项目 AI · {project}</p>,
}));
beforeEach(() => {
  vi.resetAllMocks();
  currentReport = report;
  Element.prototype.scrollIntoView = vi.fn();
  // 只替代 IPC；保留页面、体检、运行时面板以及清单的真实调用链。
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "discover_projects") return [];
    if (command === "read_project_config")
      return { path: directory + "/mise.toml", content: "", original: null };
    if (command === "project_readiness") return currentReport;
    throw new Error("未提供本机清单");
  });
});
afterEach(cleanup);

describe("项目体检与本机核对分离", () => {
  it("手动打开未发现的 Python 项目时只读取声明，点击核对后才查 Python 清单", async () => {
    render(<ProjectsView openRequest={openRequest} />);
    await screen.findByText(/Python 3\.13/);
    expect(commands()).toEqual(["discover_projects", "read_project_config", "project_readiness"]);
    fireEvent.click(screen.getByRole("button", { name: "重新体检" }));
    await screen.findByText(/Python 3\.13/);
    expect(commands().slice(3)).toEqual(["project_readiness"]);
    fireEvent.click(screen.getByRole("button", { name: "核对环境" }));
    await waitFor(() => expect(commands()).toContain("inventory_snapshot"));
    expect(invoke).toHaveBeenCalledWith(
      "inventory_snapshot",
      expect.objectContaining({ toolId: "python" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "核对环境" }));
    expect(commands().slice(4)).toEqual(["inventory_snapshot"]);
  });

  it("仅启用 AI 时保留项目证据，未启用的容器入口跳转设置而不触发探测", async () => {
    currentReport = aiOnlyReport;
    const navigate = vi.fn();
    const enabled = { ...allModules, development: false, containers: false, maintenance: false };
    render(
      <Modules.Provider value={{ enabled }}>
        <ProjectsView openRequest={openRequest} onNavigate={navigate} />
      </Modules.Provider>,
    );
    await screen.findByText(/Python 3\.13/);
    fireEvent.click(screen.getByText("项目体检"));
    expect(screen.getAllByText("未采集")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "核对环境" })).toBeNull();
    expect(screen.queryByRole("button", { name: "保存并安装" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "设置中启用容器" }));
    expect(navigate).toHaveBeenCalledWith("settings");
    expect(commands()).toEqual(["discover_projects", "read_project_config", "project_readiness"]);
    fireEvent.click(screen.getByRole("button", { name: "准备开发" }));
    const preview = within(await screen.findByRole("dialog"));
    expect(await preview.findAllByText("已跳过")).toHaveLength(3);
    expect(preview.queryByText(/拉取镜像|下载、安装/)).toBeNull();
    expect(commands().slice(3)).toEqual(["project_readiness"]);
    fireEvent.click(preview.getByRole("button", { name: "关闭" }));
    fireEvent.click(await screen.findByRole("button", { name: "查看 AI 配置" }));
    await screen.findByText("项目 AI · " + directory);
    expect(screen.queryByRole("button", { name: "继续开发" })).toBeNull();
    expect(commands().slice(3)).toEqual(["project_readiness"]);
  });

  it("丢弃切换前的迟到结果，拒绝错目录报告，允许重新体检", async () => {
    let finish!: (payload: typeof report) => void;
    const prior = new Promise<typeof report>((resolve) => {
      finish = resolve;
    });
    vi.mocked(invoke)
      .mockReturnValueOnce(prior)
      .mockResolvedValueOnce({ ...report, projectDirectory: "/wrong" });
    const { rerender } = render(<ProjectReadiness directory="/old" active dirty={false} />);
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    rerender(<ProjectReadiness directory={directory} active dirty />);
    expect((await screen.findByRole("alert")).textContent).toContain("项目目录已变化");
    await act(async () => finish({ ...report, projectDirectory: "/old" }));
    expect(screen.queryByText(/Python 3\.13/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重新体检" }));
    await screen.findByText(/Python 3\.13.*仅显示磁盘内容/);
    expect(commands()).toEqual(Array(3).fill("project_readiness"));
  });
});

describe("项目就绪汇总与准备开发", () => {
  it("重复预览重新读取磁盘，与编辑器草稿分开，冲突只提示核对文件", async () => {
    render(<ProjectReadiness directory={directory} active dirty />);
    await screen.findByText(/Python 3\.13/);
    currentReport = {
      ...report,
      domains: report.domains.map((d) =>
        d.domain === "dependencies"
          ? {
              ...d,
              required: "pnpm-lock.yaml、yarn.lock",
              observed: "多种 Node 包管理器并存",
              status: "conflict",
              evidence: ["pnpm-lock.yaml", "yarn.lock"],
              nextAction: "reviewFiles",
            }
          : d,
      ),
    };
    fireEvent.click(screen.getByRole("button", { name: "准备开发" }));
    const dialog = within(await screen.findByRole("dialog", { name: "准备开发 · 只读预览" }));
    expect(await dialog.findByText(/多种 Node 包管理器并存/)).toBeTruthy();
    expect(dialog.queryByText(/下载、安装/)).toBeNull();
    expect(dialog.getByText(/仅使用磁盘内容/)).toBeTruthy();
    expect(
      dialog.getAllByRole("button").map((b) => b.getAttribute("aria-label") || b.textContent),
    ).toEqual(["重新预览", "返回项目", "关闭"]);
    currentReport = report;
    fireEvent.click(dialog.getByRole("button", { name: "重新预览" }));
    expect(await dialog.findByText(/下载、安装/)).toBeTruthy();
    expect(dialog.queryByText(/多种 Node 包管理器/)).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "返回项目" }));
    expect(commands()).toEqual(Array(3).fill("project_readiness"));
    expect(invoke).toHaveBeenLastCalledWith("project_readiness", { path: directory });
  });

  it("混合项目中按领域核对，在已展开的面板中切换到准确的工具", async () => {
    currentReport = {
      ...report,
      domains: report.domains.map((d) =>
        d.domain === "node"
          ? {
              ...d,
              required: "22",
              status: "pending",
              evidence: [".nvmrc · 22"],
              nextAction: "checkVersion",
            }
          : d,
      ),
    };
    render(<ProjectsView openRequest={openRequest} />);
    await screen.findByText(/Node.js 22/);
    fireEvent.click(screen.getByText("项目体检"));
    expect(commands()).not.toContain("inventory_snapshot");
    const tools = () =>
      vi
        .mocked(invoke)
        .mock.calls.filter(([cmd]) => cmd === "inventory_snapshot")
        .map(([, args]) => (args as { toolId?: string }).toolId ?? "node");
    fireEvent.click(screen.getByRole("button", { name: "核对 Python" }));
    await waitFor(() => expect(tools()).toEqual(["python"]));
    fireEvent.click(screen.getByRole("button", { name: "核对 Node.js" }));
    await waitFor(() => expect(tools()).toEqual(["python", "node"]));
    fireEvent.click(screen.getByRole("button", { name: "核对 Node.js" }));
    expect(tools()).toEqual(["python", "node"]);
  });

  it("拒绝领域缺失、重复、停用状态过期和跨领域动作，读取失败清除过期预览", async () => {
    render(<ProjectReadiness directory={directory} active dirty={false} />);
    await screen.findByText(/Python 3\.13/);
    const invalid = [
      { ...report, domains: report.domains.slice(1) },
      { ...report, domains: [report.domains[1], ...report.domains.slice(1)] },
      aiOnlyReport,
      {
        ...report,
        domains: report.domains.map((d) =>
          d.domain === "ai" ? { ...d, nextAction: "openContainers" } : d,
        ),
      },
    ];
    for (const [i, payload] of invalid.entries()) {
      vi.mocked(invoke).mockResolvedValueOnce(payload);
      fireEvent.click(screen.getByRole("button", { name: i === 0 ? "准备开发" : "重新预览" }));
      expect((await screen.findByRole("alert")).textContent).toContain("体检结果不完整");
      expect(screen.queryByText(/Python 3\.13/)).toBeNull();
    }
    fireEvent.click(screen.getByRole("button", { name: "重新预览" }));
    expect(await screen.findByText("本机工具与项目版本")).toBeTruthy();
    expect(commands()).toEqual(Array(6).fill("project_readiness"));
  });

  it("新目录无需工具或凭据也可以打开和预览", async () => {
    currentReport = {
      ...report,
      domains: report.domains.map((d) => ({
        ...d,
        required: "未声明",
        status: "undeclared",
        observed: "未发现声明",
        evidence: [],
        nextAction: "none",
      })),
    };
    render(<ProjectReadiness directory={directory} active dirty={false} />);
    await screen.findByText("未发现支持的声明");
    fireEvent.click(screen.getByRole("button", { name: "准备开发" }));
    await screen.findByText(/暂时没有准备建议/);
    expect(commands()).toEqual(["project_readiness", "project_readiness"]);
  });
});
