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
    const previewLabel = "预览打开终端或 IDE";
    const previous = dialog().getByRole("button", { name: previewLabel });
    const key = Object.keys(previous).find((name) => name.startsWith("__reactProps$"))!;
    const stale = (Reflect.get(previous, key) as { onClick: () => void }).onClick;
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    click("准备开发");
    await dialog().findByText(/Node.js 22/);
    act(() => stale());
    expect(calls()).not.toContain("project_launch_plan");
    fireEvent.click(dialog().getByRole("button", { name: previewLabel }));
    await screen.findByRole("radio", { name: "终端" });
    expect(calls().filter((command) => command === "project_launch_plan")).toHaveLength(1);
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

describe("回执后的目标窗口手动核对", () => {
  const checks = () => calls().filter((cmd) => cmd === "project_compare_runtime");
  const lineFor = (tool: "node" | "python", version: string, cwd = directory) => {
    const command = dialog().getByText(tool === "node" ? /^node -p / : /^python3 -I /).textContent!;
    const nonce = command.match(/"([a-f0-9]{32})"/)![1];
    return JSON.stringify([
      "zenv-v1",
      nonce,
      tool,
      cwd,
      tool === "node" ? "/local/tools/bin/node" : "/project/.venv/bin/python3",
      version,
    ]);
  };
  const paste = (text: string) =>
    fireEvent.paste(dialog().getByLabelText("粘贴目标窗口单行结果"), {
      clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") },
    });
  const mismatch = {
    projectDirectory: directory,
    tool: "node",
    version: "20.11.0",
    requirements: { state: "supported", declarations: [{ file: ".nvmrc", version: "22" }] },
    verdict: "mismatch",
  };
  async function send(app: "终端" | "VS Code" = "终端") {
    fireEvent.click(await dialog().findByRole("radio", { name: app }));
    click(app === "终端" ? "用终端打开" : "用 VS Code 打开");
    await dialog().findByText(/系统已接收/);
  }

  it("选择 VS Code 后只核对集成终端，不自动读剪贴板、执行或声称已验证 IDE", async () => {
    userEvent.setup();
    const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    const read = vi.spyOn(navigator.clipboard, "readText");
    render(<ProjectsView openRequest={openRequest} />);
    await screen.findByRole("button", { name: "修改草稿" });
    click("修改草稿");
    click(label);
    await dialog().findByRole("radio", { name: "VS Code" });
    expect(dialog().queryByRole("region", { name: "目标窗口环境核对" })).toBeNull();
    await send("VS Code");
    expect(dialog().getByText(/VS Code 集成终端/)).toBeTruthy();
    expect(dialog().getByText(/粘贴结果可编辑/).textContent).toContain("仍未核验");
    click("核对 Node.js");
    expect(checks()).toHaveLength(0);
    const warning = dialog().getByText(/Z.Env 不会执行这条命令/);
    expect(warning.textContent).toContain("NODE_OPTIONS");
    copy.mockRejectedValueOnce(new Error("PRIVATE_CLIPBOARD"));
    click("复制核对命令");
    await dialog().findByText(/无法复制，请选中命令手动复制/);
    expect(screen.queryByText(/PRIVATE_CLIPBOARD/)).toBeNull();
    click("复制核对命令");
    await dialog().findByText("已复制");
    expect(copy.mock.calls[0][0]).toBe(dialog().getByText(/^node -p /).textContent);
    expect(copy.mock.calls[0][0]).not.toContain(directory);
    expect(read).not.toHaveBeenCalled();
    fireEvent.paste(dialog().getByLabelText("粘贴目标窗口单行结果"), {
      clipboardData: {
        getData: () => {
          throw new Error("PRIVATE_DETAILS");
        },
      },
    });
    expect(dialog().getByRole("alert").textContent).not.toContain("PRIVATE_DETAILS");
    paste("PRIVATE_KEY: PRIVATE_VALUE");
    expect(dialog().getByRole("alert").textContent).not.toContain("PRIVATE_VALUE");
    paste(lineFor("node", "20.11.0", "/other"));
    expect(dialog().getByRole("alert").textContent).toContain("工作目录");
    expect(checks()).toHaveLength(0);
    vi.mocked(invoke).mockResolvedValueOnce(mismatch);
    paste(lineFor("node", "20.11.0"));
    await dialog().findByText(/回传版本不符合/);
    expect(dialog().getByText("/local/tools/bin/node")).toBeTruthy();
    expect(dialog().getByText("20.11.0")).toBeTruthy();
    expect(dialog().getByText("22")).toBeTruthy();
    expect(invoke).toHaveBeenLastCalledWith("project_compare_runtime", {
      path: directory,
      tool: "node",
      version: "20.11.0",
    });
    const sent = JSON.stringify(vi.mocked(invoke).mock.calls);
    expect(sent).not.toMatch(
      /PRIVATE_|\/local\/tools|zenv-v1|write_project_config|operation_execute/,
    );
    click("清除核对");
    expect(dialog().queryByText("/local/tools/bin/node")).toBeNull();
    expect(calls().filter((c) => c === "project_launch_execute")).toHaveLength(1);
    copy.mockRestore();
    read.mockRestore();
  });

  it("更换工具丢弃前一次回复，反复粘贴只发起一次核对，下一回执不能复用旧结果", async () => {
    render(view);
    await send();
    click("核对 Node.js");
    const old = lineFor("node", "20.11.0");
    let resolve!: (data: unknown) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const input = dialog().getByLabelText("粘贴目标窗口单行结果");
    paste(old);
    fireEvent.paste(input, { clipboardData: { getData: () => old } });
    expect(checks()).toHaveLength(1);
    click("核对 Python");
    await act(async () => resolve(mismatch));
    expect(dialog().queryByText("/local/tools/bin/node")).toBeNull();
    paste(old);
    expect(dialog().getByRole("alert").textContent).toContain("当前工具");
    expect(dialog().getByText(/python3 隔离模式/)).toBeTruthy();
    const current = lineFor("python", "3.12.3");
    vi.mocked(invoke).mockResolvedValueOnce({
      projectDirectory: directory,
      tool: "python",
      version: "3.12.3",
      requirements: {
        state: "supported",
        declarations: [{ file: "pyproject.toml", version: ">=3.12" }],
      },
      verdict: "satisfied",
    });
    paste(current);
    await dialog().findByText("回传版本符合当前磁盘声明。");
    expect(dialog().getByText("/project/.venv/bin/python3")).toBeTruthy();
    plan = { ...plan, permit: { planId: "launch-abc-3", expiresAt: Date.now() + 120000 } };
    click("打开其他工具");
    await send("VS Code");
    click("核对 Python");
    paste(current);
    expect(dialog().getByRole("alert").textContent).toContain("最新命令");
    expect(checks()).toHaveLength(2);
  });

  it("过期和模块停用均清除状态，迟到结果不能复活", async () => {
    const page = (development: boolean) => (
      <Modules.Provider value={{ enabled: { ...allModules, development } }}>
        <ProjectsView openRequest={openRequest} />
      </Modules.Provider>
    );
    const { rerender } = render(page(true));
    await screen.findByRole("button", { name: label });
    click(label);
    await send();
    vi.useFakeTimers();
    try {
      click("核对 Node.js");
      act(() => vi.advanceTimersByTime(120_001));
      expect(dialog().getByRole("alert").textContent).toContain("过期");
      expect(dialog().queryByLabelText("粘贴目标窗口单行结果")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    click("重新核对 Node.js");
    let resolve!: (data: unknown) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    paste(lineFor("node", "20.11.0"));
    rerender(page(false));
    await act(async () => resolve(mismatch));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("/local/tools/bin/node")).toBeNull();
    expect(screen.queryByRole("button", { name: label })).toBeNull();
    expect(checks()).toHaveLength(1);
  });

  it("切走项目页即关闭核对，迟到的结果和标记不能跨会话复用", async () => {
    const page = (active: boolean) => <ProjectsView active={active} openRequest={openRequest} />;
    const { rerender } = render(page(true));
    await screen.findByRole("button", { name: label });
    click(label);
    await send("VS Code");
    click("核对 Node.js");
    const old = lineFor("node", "20.11.0");
    let resolve!: (data: unknown) => void;
    vi.mocked(invoke).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    paste(old);
    rerender(page(false));
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(page(true));
    plan = { ...plan, permit: { planId: "launch-abc-4", expiresAt: Date.now() + 120000 } };
    click(label);
    await send("VS Code");
    click("核对 Node.js");
    await act(async () => resolve(mismatch));
    expect(dialog().queryByText("/local/tools/bin/node")).toBeNull();
    paste(old);
    expect(dialog().getByRole("alert").textContent).toContain("最新命令");
    expect(checks()).toHaveLength(1);
    click("完成");
    click(label);
    await dialog().findByText(/上次请求/);
    expect(dialog().queryByRole("region", { name: "目标窗口环境核对" })).toBeNull();
  });

  it("冲突、无声明与失败不会沿用先前结论或暴露异常原文", async () => {
    render(view);
    await send();
    for (const [state, text] of [
      ["conflict", /声明相互冲突/],
      ["unspecified", /未找到版本声明/],
      ["unknown", /部分项目声明无法解析/],
    ] as const) {
      click(state === "conflict" ? "核对 Node.js" : "重新核对 Node.js");
      vi.mocked(invoke).mockResolvedValueOnce({
        ...mismatch,
        verdict: "unknown",
        requirements: {
          state,
          declarations: state === "unspecified" ? [] : [{ file: ".nvmrc", version: null }],
        },
      });
      paste(lineFor("node", "20.11.0"));
      await dialog().findByText(text);
      expect(dialog().queryByText(/回传版本符合/)).toBeNull();
    }
    click("重新核对 Node.js");
    vi.mocked(invoke).mockRejectedValueOnce(new Error("PRIVATE_DETAILS"));
    paste(lineFor("node", "20.11.0"));
    expect((await dialog().findByRole("alert")).textContent).not.toContain("PRIVATE_DETAILS");
    expect(dialog().queryByText("/local/tools/bin/node")).toBeNull();
  });
});
