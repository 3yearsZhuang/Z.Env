// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import AiWorkspace from "./AiWorkspace";
import { demoWorkspace, demoPreview } from "../lib/aiWorkspacePreview";
import type { Change, Workspace } from "../api/aiWorkspace";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../api", () => ({
  errorMessage: String,
}));

const path = "/work/app";
let data: Workspace;
let lastChange: Change;
const submitted = vi.fn();
const launch = (preview = false) => render(<AiWorkspace project={path} preview={preview} />);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
beforeEach(() => {
  vi.resetAllMocks();
  data = demoWorkspace(path);
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "ai_workspace_load") return structuredClone(data);
    if (command === "ai_workspace_preview") {
      const { request } = args as {
        request: { project: string; revision: string; change: Change };
      };
      expect(request.project).toBe(path);
      expect(request.revision).toBe(data.revision);
      lastChange = request.change;
      return demoPreview(request);
    }
    if (command === "ai_workspace_apply") {
      submitted(args);
      return undefined;
    }
    throw new Error("意外命令");
  });
});
afterEach(cleanup);

it("没有已读项目时 AI 不读取目录，也不提供第二个项目选择器", () => {
  render(<AiWorkspace project="" />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});

it("清除筛选后仍保留当前配置类别和原始列表，不触发配置写入", async () => {
  launch();
  await screen.findByText("文档检索");
  click(/^Skills/);
  fill("搜索当前配置", "no-such-skill");
  expect(screen.getByRole("status").textContent).toContain("没有匹配的配置");
  click("清除搜索");
  expect(screen.getByRole("button", { name: /^Skills/ }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByText("变更审查")).toBeTruthy();
  expect(screen.queryByText("文档检索")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(submitted).not.toHaveBeenCalled();
});

it("新建 stdio 服务保留独立参数，确认前不写入，确认只传后端预览 ID", async () => {
  launch();
  fireEvent.click(await screen.findByRole("button", { name: "新建服务" }));
  fill("名称", "索引");
  fill("标识", "index");
  click("本地命令");
  fill("可执行文件", "project-index");
  fill("启动参数，每行一个", "--root\n/path with space");
  click("HTTP");
  fill("Streamable HTTP 地址", "https://example.test/mcp");
  click("本地命令");
  expect(screen.getByLabelText("可执行文件")).toHaveProperty("value", "project-index");
  click("Codex");
  click("Claude Code");
  click("预览变更");
  await screen.findByText(".codex/config.toml");
  expect(screen.getByText(".mcp.json")).toBeTruthy();
  expect(lastChange.asset.data).toEqual({
    type: "stdio",
    command: "project-index",
    args: ["--root", "/path with space"],
  });
  expect(submitted).not.toHaveBeenCalled();
  click("确认保存");
  await screen.findByText(/已更新 2 个项目文件/);
  expect(submitted).toHaveBeenCalledTimes(1);
  expect(submitted).toHaveBeenCalledWith({ id: "demo" });
});

it("技能的共享目录同时选中 Gemini，取消操作保留草稿", async () => {
  launch();
  await screen.findByText("文档检索");
  click(/^Skills/);
  click("新建 Skill");
  fill("名称", "审查");
  fill("标识", "changes");
  fill("使用场景", "检查改动");
  fill("技能正文", "请核对测试。");
  click("Codex");
  const gemini = screen.getByRole("button", { name: "Gemini CLI" });
  expect(gemini.getAttribute("aria-pressed")).toBe("true");
  expect(gemini).toHaveProperty("disabled", true);
  click("预览变更");
  await screen.findByText(".agents/skills/changes/SKILL.md");
  expect(screen.queryByText(".gemini/skills/changes/SKILL.md")).toBeNull();
  click("返回");
  click("取消");
  click("继续编辑");
  expect(screen.getByLabelText("技能正文")).toHaveProperty("value", "请核对测试。");
  click("取消");
  click("放弃修改");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(submitted).not.toHaveBeenCalled();
});

it("提示词调整范围仅预览变化文件，浏览器禁止提交", async () => {
  launch(true);
  await screen.findByText("文档检索");
  click(/^提示词/);
  click("项目约定 · Claude Code");
  click("预览变更");
  await screen.findByText("CLAUDE.md");
  expect(screen.queryByText("AGENTS.md")).toBeNull();
  expect(screen.getByRole("button", { name: "确认保存" })).toHaveProperty("disabled", true);
  expect(submitted).not.toHaveBeenCalled();
});

it("删除后端冲突时不宣称成功，下一次确认必须重新预览", async () => {
  launch();
  await screen.findByText("文档检索");
  click("删除 文档检索");
  click("预览变更");
  await screen.findByRole("button", { name: "确认删除" });
  vi.mocked(invoke).mockRejectedValueOnce(new Error("外部修改"));
  click("确认删除");
  await screen.findByText(/外部修改/);
  expect(screen.queryByRole("button", { name: "确认删除" })).toBeNull();
  expect(screen.getByRole("button", { name: "预览变更" })).toBeTruthy();
  expect(screen.queryByText(/已更新/)).toBeNull();
});

it("撤销也经过预览，刷新失败禁止旧配置继续写入", async () => {
  data.undo = { asset: data.assets[0], remove: true };
  launch();
  await screen.findByText("文档检索");
  click("撤销上次更改");
  click("预览变更");
  await screen.findByText("确认配置变更");
  expect(lastChange.remove).toBe(true);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "关闭" }));
  vi.mocked(invoke).mockRejectedValueOnce("配置库不可读");
  click("刷新");
  await screen.findByText(/配置库不可读/);
  expect(screen.getByRole("button", { name: "新建服务" })).toHaveProperty("disabled", true);
  click("重试");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "新建服务" })).toHaveProperty("disabled", false),
  );
  expect(submitted).not.toHaveBeenCalled();
});

it("项目内 AI 不接受另一个规范目录的读取回执", async () => {
  vi.mocked(invoke).mockResolvedValueOnce(demoWorkspace("/work/other"));
  render(<AiWorkspace project={path} />);
  expect((await screen.findByRole("alert")).textContent).toContain("项目目录已变化");
  expect(screen.queryByText("文档检索")).toBeNull();
  expect(screen.queryByRole("button", { name: "新建服务" })).toBeNull();
  expect(submitted).not.toHaveBeenCalled();
});

it("项目内 AI 只确认与当前项目一致的预览回执", async () => {
  render(<AiWorkspace project={path} />);
  await screen.findByText("文档检索");
  click("删除 文档检索");
  vi.mocked(invoke).mockResolvedValueOnce({
    id: "misdirected-plan",
    project: "/work/other",
    files: [],
  });
  click("预览变更");
  expect((await screen.findByRole("alert")).textContent).toContain("项目目录与当前目录不一致");
  expect(screen.queryByRole("button", { name: "确认删除" })).toBeNull();
  expect(screen.getByRole("button", { name: "预览变更" })).toBeTruthy();
  expect(submitted).not.toHaveBeenCalled();
});

it("选择 Agent 只筛选可见配置，不生成预览或写入文件", async () => {
  const { rerender } = render(<AiWorkspace project={path} kind="skill" />);
  await screen.findByText("变更审查");
  rerender(<AiWorkspace project={path} kind="skill" agent="claude" />);
  expect(screen.queryByText("变更审查")).toBeNull();
  expect(screen.getByText("发布说明")).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)).toEqual(["ai_workspace_load"]);
  expect(submitted).not.toHaveBeenCalled();
});

it("keeps an unchanged Skill draft after explicitly refreshing a stale preview, but blocks a changed original", async () => {
  launch();
  await screen.findByText("文档检索");
  click(/^Skills/);
  click("编辑 变更审查");
  fill("名称", "待保留的草稿");
  data.revision = "new-revision";
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "ai_workspace_load") return structuredClone(data);
    if (command === "ai_workspace_preview") {
      const { request } = args as {
        request: { project: string; revision: string; change: Change };
      };
      if (request.revision !== data.revision) throw "项目配置库已更新，请刷新后重试";
      lastChange = request.change;
      return demoPreview(request);
    }
    throw new Error("unexpected apply");
  });
  click("预览变更");
  await screen.findByRole("button", { name: "保留草稿并重新读取" });
  click("保留草稿并重新读取");
  await screen.findByRole("button", { name: "确认当前同步范围" });
  expect(screen.getByLabelText("名称")).toHaveProperty("value", "待保留的草稿");
  expect(screen.getByRole("button", { name: "预览变更" })).toHaveProperty("disabled", true);
  click("确认当前同步范围");
  click("预览变更");
  await screen.findByRole("button", { name: "确认保存" });
  expect(lastChange.asset.clients).toEqual([]);
  const apply = screen.getByRole("button", { name: "确认保存" });
  const key = Object.keys(apply).find((prop) => prop.startsWith("__reactProps$"))!;
  const oldApply = (Reflect.get(apply, key) as { onClick: () => void }).onClick;
  act(() => {
    click("返回");
    oldApply();
  });
  click("预览变更");
  const applyBeforeClose = await screen.findByRole("button", { name: "确认保存" });
  const closeKey = Object.keys(applyBeforeClose).find((prop) => prop.startsWith("__reactProps$"))!;
  const staleCloseApply = (Reflect.get(applyBeforeClose, closeKey) as { onClick: () => void })
    .onClick;
  act(() => {
    click("关闭");
    staleCloseApply();
  });
  await screen.findByRole("heading", { name: "放弃未保存的修改？" });
  click("继续编辑");
  expect(screen.queryByRole("button", { name: "确认保存" })).toBeNull();
  data.revision = "third-revision";
  data.assets = data.assets.map((asset) =>
    asset.data.type === "skill" ? { ...asset, title: "外部更新" } : asset,
  );
  click("预览变更");
  await screen.findByRole("button", { name: "保留草稿并重新读取" });
  click("保留草稿并重新读取");
  await screen.findByText(/无法确认原条目未变更/);
  expect(screen.getByLabelText("名称")).toHaveProperty("value", "待保留的草稿");
  expect(screen.getByRole("button", { name: "预览变更" })).toHaveProperty("disabled", true);
  expect(invoke).not.toHaveBeenCalledWith("ai_workspace_apply", expect.anything());

  cleanup();
  data = demoWorkspace(path);
  let resolve: ((value: Workspace) => void) | undefined;
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "ai_workspace_load") {
      if (!data.revision.endsWith("later")) return structuredClone(data);
      return new Promise((done) => {
        resolve = done;
      });
    }
    throw "项目配置库已更新，请刷新后重试";
  });
  launch();
  await screen.findByText("文档检索");
  click(/^Skills/);
  click("编辑 变更审查");
  click("预览变更");
  await screen.findByRole("button", { name: "保留草稿并重新读取" });
  data.revision += "-later";
  click("保留草稿并重新读取");
  const hidden = vi.spyOn(document, "hidden", "get");
  act(() => {
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await act(async () => resolve?.(structuredClone(data)));
  hidden.mockRestore();
  expect(screen.queryByRole("button", { name: "确认当前同步范围" })).toBeNull();
  expect(screen.getByText(/离开页面后已结束这次恢复/)).toBeTruthy();
});
