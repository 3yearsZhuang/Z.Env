// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { allModules, Modules } from "../lib/modules";
import ProjectsView from "./ProjectsView";
import ProjectReadiness from "./ProjectReadiness";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./TomlEditor", () => ({ default: () => <div>编辑器</div> }));
vi.mock("./PresetLibrary", () => ({ default: () => null }));

const directory = "/work/项目";
const report = {
  projectDirectory: directory,
  node: { state: "unspecified", declarations: [] },
  python: { state: "supported", declarations: [{ file: ".python-version", version: "3.13" }] },
  manifests: ["pyproject.toml"],
  locks: ["uv.lock"],
  ai: [".mcp.json"],
  containers: ["compose.yaml"],
  unknown: [],
  lockConflict: false,
};
const commands = () => vi.mocked(invoke).mock.calls.map(([command]) => command);
const openRequest = { path: directory };

beforeEach(() => {
  vi.resetAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  // 只替代 IPC；保留页面、体检、运行时面板以及清单的真实调用链。
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "discover_projects") return [];
    if (command === "read_project_config")
      return { path: directory + "/mise.toml", content: "", original: null };
    if (command === "project_readiness") return report;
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
    const navigate = vi.fn();
    const openAi = vi.fn();
    const enabled = { ...allModules, development: false, containers: false, maintenance: false };
    render(
      <Modules.Provider value={{ enabled }}>
        <ProjectsView openRequest={openRequest} onNavigate={navigate} openAi={openAi} />
      </Modules.Provider>,
    );
    await screen.findByText(/Python 3\.13/);
    fireEvent.click(screen.getByText("项目体检"));
    expect(screen.queryByRole("button", { name: "核对环境" })).toBeNull();
    expect(screen.queryByRole("button", { name: "保存并安装" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看 AI 配置" }));
    expect(openAi).toHaveBeenCalledWith(directory);
    fireEvent.click(screen.getByRole("button", { name: "设置中启用容器" }));
    expect(navigate).toHaveBeenCalledWith("settings");
    expect(commands()).toEqual(["discover_projects", "read_project_config", "project_readiness"]);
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
