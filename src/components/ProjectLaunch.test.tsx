// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { executeLaunch, previewLaunch, type LaunchPreview } from "../api/projectLaunch";
import { allModules, Modules, type ModuleCatalog } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import ProjectLaunch from "./ProjectLaunch";
import ProjectsView from "./ProjectsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./TomlEditor", () => ({
  default: ({ onChange }: { onChange: (s: string) => void }) => (
    <button onClick={() => onChange("PRIVATE_DRAFT")}>修改草稿</button>
  ),
}));
vi.mock("./PresetLibrary", () => ({ default: () => null }));

const directory = "/work/开发 ' $HOME";
const label = "打开终端或 IDE";
const openRequest = { path: directory };
const planId = "launch-abc-1";
const baseline = { kind: "commit" as const, branch: "feat/demo", oid: "1a".repeat(20) };
const receipt = { planId, projectDirectory: directory, target: "vsCode", sentAt: 1000 };
const calls = () => vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const dialog = () => within(screen.getByRole("dialog"));
let plan: LaunchPreview;
const view = (
  <ProjectLaunch directory={directory} open onOpenChange={() => {}} dirty={false} busy={false} />
);

beforeEach(() => {
  vi.resetAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  plan = {
    projectDirectory: directory,
    targets: ["terminal", "vsCode"],
    baseline,
    permit: { planId, expiresAt: Date.now() + 120000 },
  };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "discover_projects") return [];
    if (cmd === "read_project_config")
      return { path: directory + "/mise.toml", original: "", content: "" };
    if (cmd === "project_readiness")
      return demoReadiness(
        { path: directory, tools: ["node"], hasMiseToml: true },
        { node: "22" },
        allModules,
      );
    if (cmd === "project_launch_plan") return plan;
    if (cmd === "operation_cancel") return;
    if (cmd === "project_launch_execute") return { ...receipt, ...args };
    throw Error("unexpected: " + cmd);
  });
});
afterEach(cleanup);

describe("从项目打开终端或编辑器", () => {
  it("只从已读目录进入，草稿不保存，选择不触发启动，回执只限本项目", async () => {
    render(<ProjectsView openRequest={openRequest} />);
    await screen.findByRole("button", { name: "修改草稿" });
    expect(calls()).toEqual(["discover_projects", "read_project_config", "project_readiness"]);
    click("修改草稿");
    click(label);
    await dialog().findByText("feat/demo");
    expect(invoke).toHaveBeenLastCalledWith("project_launch_plan", { path: directory });
    expect(dialog().getByText(/未保存的草稿/)).toBeTruthy();
    fireEvent.click(dialog().getByRole("radio", { name: "VS Code" }));
    expect(calls()).not.toContain("project_launch_execute");
    click("用 VS Code 打开");
    await dialog().findByText(/系统已接收/);
    expect(invoke).toHaveBeenLastCalledWith("project_launch_execute", { planId, target: "vsCode" });
    expect(dialog().getByText(/尚未验证/)).toBeTruthy();
    expect(JSON.stringify(vi.mocked(invoke).mock.calls)).not.toContain("PRIVATE_DRAFT");
    click("完成");
    expect(calls()).not.toContain("operation_cancel");
    click(label);
    await dialog().findByText(/上次请求/);
    await dialog().findByRole("radio", { name: "终端" });
    click("取消");
    expect(invoke).toHaveBeenCalledWith("operation_cancel", { id: planId });
    fireEvent.change(screen.getByLabelText("项目目录或配置文件"), { target: { value: "/other" } });
    expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(calls()).not.toContain("write_project_config");
  });

  it("从准备开发进入独立确认，Esc 返回页头并撤销请求", async () => {
    const user = userEvent.setup();
    render(<ProjectsView openRequest={openRequest} />);
    await screen.findByText(/Node.js 22/);
    click("准备开发");
    await dialog().findByText(/Node.js 22/);
    expect(calls()).not.toContain("project_launch_plan");
    fireEvent.click(dialog().getByRole("button", { name: label }));
    await screen.findByRole("radio", { name: "终端" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: label })),
    );
    expect(invoke).toHaveBeenCalledWith("operation_cancel", { id: planId });
    expect(calls()).not.toContain("project_launch_execute");
  });

  it("同一项目重新打开时提示分支或提交变化，重新载入后清除上次记录", async () => {
    const { rerender } = render(<ProjectsView openRequest={openRequest} />);
    await screen.findByText(/Node.js 22/);
    click(label);
    fireEvent.click(await dialog().findByRole("button", { name: "用终端打开" }));
    await dialog().findByText(/系统已接收/);
    click("完成");
    rerender(<ProjectsView openRequest={openRequest} active={false} />);
    rerender(<ProjectsView openRequest={openRequest} active />);
    plan = { ...plan, baseline: { ...baseline, branch: "feat/new" } };
    click(label);
    await dialog().findByText(/当前分支与上次/);
    expect(dialog().getByText("feat/demo")).toBeTruthy();
    expect(dialog().getByText("feat/new")).toBeTruthy();
    click("取消");
    plan = { ...plan, baseline: { ...baseline, oid: "a".repeat(40) } };
    click(label);
    await dialog().findByText(/当前提交与上次/);
    click("取消");
    click("重新读取");
    await screen.findByText(/Node.js 22/);
    click(label);
    await dialog().findByText("feat/demo");
    expect(dialog().queryByText(/上次请求/)).toBeNull();
    expect(calls().filter((c) => c === "project_launch_execute")).toHaveLength(1);
  });

  it("停用开发环境后移除入口并撤销迟到的请求", async () => {
    let finish!: (result: LaunchPreview) => void;
    const pending = new Promise<LaunchPreview>((resolve) => {
      finish = resolve;
    });
    const page = (development: boolean) => (
      <Modules.Provider value={{ enabled: { ...allModules, development } }}>
        <ProjectsView openRequest={openRequest} />
      </Modules.Provider>
    );
    const { rerender } = render(page(true));
    await screen.findByText(/Node.js 22/);
    vi.mocked(invoke).mockReturnValueOnce(pending);
    click(label);
    await waitFor(() => expect(calls()).toContain("project_launch_plan"));
    rerender(page(false));
    await act(async () => finish(plan));
    expect(invoke).toHaveBeenCalledWith("operation_cancel", { id: planId });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(calls()).not.toContain("project_launch_execute");
  });

  it("发送中不重复打开，失败后需取得新计划", async () => {
    render(view);
    const confirm = await dialog().findByRole("button", { name: "用终端打开" });
    let reject!: (reason: string) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((_, r) => {
        reject = r;
      }),
    );
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(calls().filter((c) => c === "project_launch_execute")).toHaveLength(1);
    expect(dialog().queryByRole("button", { name: "关闭" })).toBeNull();
    await act(async () => reject("Git 基线已变化"));
    expect(dialog().getByRole("alert").textContent).toContain("Git 基线已变化");
    expect(dialog().queryByRole("button", { name: "用终端打开" })).toBeNull();
    plan = { ...plan, permit: { planId: "launch-abb-2", expiresAt: Date.now() + 120000 } };
    click("重新核对");
    fireEvent.click(await dialog().findByRole("button", { name: "用终端打开" }));
    await dialog().findByText(/系统已接收/);
    expect(invoke).toHaveBeenLastCalledWith("project_launch_execute", {
      planId: "launch-abb-2",
      target: "terminal",
    });
  });

  it("其他平台只复制路径，无探测或启动", async () => {
    const user = userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const catalog: ModuleCatalog = {
      schemaVersion: 1,
      platform: "linux",
      firstRun: false,
      revision: 1,
      enabled: allModules,
      modules: [],
    };
    render(<Modules.Provider value={{ enabled: allModules, catalog }}>{view}</Modules.Provider>);
    expect(dialog().getByText(/手动打开/)).toBeTruthy();
    await user.click(dialog().getByRole("button", { name: "复制目录" }));
    expect(copy).toHaveBeenCalledWith(directory);
    expect(calls()).toEqual([]);
  });

  it("无可用程序时可重试，浏览器示例无执行授权", async () => {
    plan = { ...plan, targets: [], permit: null, baseline: { kind: "unknown" } };
    const { unmount } = render(view);
    await dialog().findByText(/在标准位置未找到/);
    expect(dialog().queryByRole("radio")).toBeNull();
    unmount();
    plan = { ...plan, targets: ["terminal"] };
    render(
      <Modules.Provider value={{ enabled: allModules, preview: true }}>{view}</Modules.Provider>,
    );
    const btn = await dialog().findByRole("button", { name: "用终端打开" });
    expect(btn.hasAttribute("disabled")).toBe(true);
    fireEvent.click(btn);
    expect(calls()).toEqual(["project_launch_plan", "project_launch_plan"]);
  });

  it("拒绝错目录、不支持的应用、矛盾授权、过期和错误回执", async () => {
    for (const change of [
      { projectDirectory: "/wrong" },
      { targets: ["other"] },
      { targets: ["cursor", "cursor"] },
      { targets: [] },
      { permit: null },
      { permit: { planId, expiresAt: 0 } },
      { baseline: { ...baseline, oid: "secret" } },
    ]) {
      vi.mocked(invoke).mockResolvedValueOnce({ ...plan, ...change });
      await expect(previewLaunch(directory, false)).rejects.toThrow("重新核对");
    }
    await expect(executeLaunch(plan, "cursor")).rejects.toThrow("已失效");
    await expect(
      executeLaunch({ ...plan, permit: { planId, expiresAt: 0 } }, "terminal"),
    ).rejects.toThrow("已失效");
    expect(calls()).not.toContain("project_launch_execute");
    for (const change of [
      { target: "cursor" },
      { planId: "wrong" },
      { projectDirectory: "/wrong" },
      { sentAt: 0 },
    ]) {
      vi.mocked(invoke).mockResolvedValueOnce({ ...receipt, ...change });
      await expect(executeLaunch(plan, "vsCode")).rejects.toThrow("系统回执");
    }
  });
});
