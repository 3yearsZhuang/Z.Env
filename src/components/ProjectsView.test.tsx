// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { open } from "@tauri-apps/plugin-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  discoverProjects,
  installAllProject,
  readProjectConfig,
  presetParseTools,
  writeProjectConfig,
  type DiscoveredProject,
} from "../api";
import ProjectsView from "./ProjectsView";
import type { TomlEditorProps } from "./TomlEditor";

vi.mock("../api", () => ({
  discoverProjects: vi.fn(),
  readProjectConfig: vi.fn(),
  presetParseTools: vi.fn(),
  writeProjectConfig: vi.fn(),
  installAllProject: vi.fn(),
  detectToolSources: vi.fn(),
  stableBinPath: vi.fn(),
  bindProjectPath: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("./ProjectReadiness", () => ({ default: () => <p>项目体检</p> }));
vi.mock("./AiWorkspace", () => ({
  default: ({ project }: { project: string }) => <p>项目 AI · {project}</p>,
}));
vi.mock("./PresetLibrary", () => ({ default: () => <div>预设库</div> }));
vi.mock("./ProjectEnvironmentPanel", () => ({
  default: ({
    onChanged,
    dirty,
    preferredTool,
  }: {
    onChanged: () => void;
    dirty: boolean;
    preferredTool: string;
  }) => (
    <button onClick={onChanged} data-dirty={dirty} data-tool={preferredTool}>
      完成项目环境操作
    </button>
  ),
}));
vi.mock("./TomlEditor", () => ({
  default: ({ value, onChange }: TomlEditorProps) => (
    <textarea
      aria-label="配置内容"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

const projects: DiscoveredProject[] = Array.from({ length: 56 }, (_, index) => ({
  name: `project-${index + 1}`,
  path: `/work/project-${index + 1}`,
  hasMiseToml: true,
  tools: ["node"],
  missingTools: [],
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(discoverProjects).mockResolvedValue(projects);
  vi.mocked(readProjectConfig).mockImplementation(async (path) => ({
    path: path.endsWith("/mise.toml") ? path : `${path}/mise.toml`,
    content: '[tools]\nnode = "22"',
    original: '[tools]\nnode = "22"',
  }));
  vi.mocked(writeProjectConfig).mockResolvedValue("保存成功");
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

describe("项目发现与编辑流程", () => {
  it("载入后仍聚焦编辑区，但只滚动到文件标题，不强制滚至编辑区底部", async () => {
    render(<ProjectsView />);
    fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
    const heading = await screen.findByRole("heading", { name: /mise\.toml/ });
    const editor = heading.closest("section");
    expect(document.activeElement).toBe(editor);
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts;
    expect(scrolled).toContain(heading);
    expect(scrolled).not.toContain(editor);
  });

  it("离开准备环境时卸载核对弹窗，返回后重新核对同一个工具", async () => {
    render(<ProjectsView />);
    fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
    fireEvent.click(await screen.findByRole("button", { name: "核对环境" }));
    const previous = await screen.findByRole("button", { name: "完成项目环境操作" });
    fireEvent.click(screen.getByRole("button", { name: "AI 配置" }));
    await screen.findByText("项目 AI · " + projects[0].path);
    expect(previous.isConnected).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "准备环境" }));
    const next = await screen.findByRole("button", { name: "完成项目环境操作" });
    expect(next).not.toBe(previous);
    expect(next.dataset.tool).toBe(previous.dataset.tool);
  });

  it("Python 项目无需先保存空文件即可核对和预览，编辑后保护草稿", async () => {
    vi.mocked(discoverProjects).mockResolvedValueOnce([
      { ...projects[0], hasMiseToml: false, tools: ["python"] },
    ]);
    vi.mocked(readProjectConfig).mockResolvedValueOnce({
      path: "/work/project-1/mise.toml",
      content: "",
      original: null,
    });
    render(<ProjectsView />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "载入 project-1",
        description: "/work/project-1 未配置 推断 · python",
      }),
    );
    await screen.findByText("项目体检");
    expect(
      screen.getByRole("button", {
        name: "载入 project-1",
        description: "/work/project-1 当前项目 推断 · python",
      }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "完成项目环境操作" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "核对环境" }));
    const preview = await screen.findByRole("button", { name: "完成项目环境操作" });
    expect(preview.dataset.tool).toBe("python");
    expect(preview.dataset.dirty).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "核对环境" }));
    expect(document.activeElement?.contains(preview)).toBe(true);
    fireEvent.change(await screen.findByRole("textbox", { name: "配置内容" }), {
      target: { value: "[tools]" },
    });
    expect(preview.dataset.dirty).toBe("true");
    expect(writeProjectConfig).not.toHaveBeenCalled();
  });

  it("扫描失败可以重试，项目选择器失败也明确反馈", async () => {
    const user = userEvent.setup();
    vi.mocked(discoverProjects).mockRejectedValueOnce("无法扫描目录");
    vi.mocked(open).mockRejectedValueOnce("目录选择器不可用");
    render(<ProjectsView />);
    expect((await screen.findByRole("alert")).textContent).toContain("无法扫描目录");
    await user.click(screen.getByRole("button", { name: "重新扫描" }));
    await screen.findByRole("button", { name: "载入 project-1" });
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByRole("button", { name: "选择文件夹" }));
    expect((await screen.findByRole("alert")).textContent).toContain("选择项目目录失败");
  });

  it("分页显示完整项目集合，搜索能找到第 50 项之后的项目", async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await screen.findByRole("button", { name: "载入 project-1" });
    await user.click(screen.getByRole("button", { name: "下一页项目" }));
    expect(screen.getByRole("button", { name: "载入 project-7" })).toBeTruthy();
    const search = screen.getByRole("searchbox", { name: "搜索项目名称或路径" });
    await user.type(search, "project-56");
    expect(screen.getByRole("button", { name: "载入 project-56" })).toBeTruthy();
    await user.clear(search);
    await user.type(search, "不存在的项目");
    expect(screen.getByText("没有匹配的项目")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "清除搜索" }));
    expect(screen.getByRole("button", { name: "载入 project-1" })).toBeTruthy();
  });

  it("保存期间禁止切换目标和重复提交，完成后恢复编辑", async () => {
    const user = userEvent.setup();
    let finish!: (value: string) => void;
    vi.mocked(writeProjectConfig).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<ProjectsView />);
    await user.click(await screen.findByRole("button", { name: "载入 project-1" }));
    const editor = await screen.findByRole("textbox", { name: "配置内容" });
    fireEvent.change(editor, { target: { value: '[tools]\nnode = "24"' } });
    const save = screen.getByRole("button", { name: "保存配置" });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(writeProjectConfig).toHaveBeenCalledOnce();
    expect(writeProjectConfig).toHaveBeenCalledWith(
      "/work/project-1/mise.toml",
      '[tools]\nnode = "24"',
      '[tools]\nnode = "22"',
    );
    expect((screen.getByLabelText("项目目录或配置文件") as HTMLInputElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "载入 project-2" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.change(editor, { target: { value: "保存时输入" } });
    expect((editor as HTMLTextAreaElement).value).toBe('[tools]\nnode = "24"');
    await act(async () => finish("保存成功"));
    expect((screen.getByRole("button", { name: "保存配置" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect(screen.getByText("与载入内容一致")).toBeTruthy();
  });

  it("取消项目切换时保留草稿、保存目标和编辑会话", async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await user.click(await screen.findByRole("button", { name: "载入 project-1" }));
    const editor = await screen.findByRole("textbox", { name: "配置内容" });
    fireEvent.change(editor, { target: { value: "修改" } });
    await user.click(screen.getByRole("button", { name: "载入 project-2" }));
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(readProjectConfig).toHaveBeenCalledOnce();
    expect((editor as HTMLTextAreaElement).value).toBe("修改");
    await user.click(screen.getByRole("button", { name: "保存配置" }));
    expect(writeProjectConfig).toHaveBeenCalledWith(
      "/work/project-1/mise.toml",
      "修改",
      '[tools]\nnode = "22"',
    );
  });

  it("关闭项目前确认放弃草稿，并恢复完整项目列表", async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await user.click(await screen.findByRole("button", { name: "载入 project-1" }));
    const editor = await screen.findByRole("textbox", { name: "配置内容" });
    fireEvent.change(editor, { target: { value: "修改" } });
    await user.click(screen.getByRole("button", { name: "关闭项目" }));
    await user.click(screen.getByRole("button", { name: "放弃修改并关闭" }));
    expect(screen.queryByRole("textbox", { name: "配置内容" })).toBeNull();
    expect(screen.getByLabelText("项目目录或配置文件")).toHaveProperty("value", "");
    expect(screen.getByRole("button", { name: "载入 project-2" })).toBeTruthy();
    expect(writeProjectConfig).not.toHaveBeenCalled();
  });

  it("安装前明确显示配置路径，确认前不写入或安装", async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await user.click(await screen.findByRole("button", { name: "载入 project-1" }));
    await user.click(await screen.findByRole("button", { name: "保存并安装" }));
    expect(screen.getByRole("dialog").textContent).toContain("/work/project-1/mise.toml");
    expect(installAllProject).not.toHaveBeenCalled();
    expect(writeProjectConfig).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "确认保存并安装" }));
    expect(installAllProject).toHaveBeenCalledOnce();
  });

  it("读取另一个项目失败时保留草稿，撤销旧保存目标", async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await user.click(await screen.findByRole("button", { name: "载入 project-1" }));
    const editor = await screen.findByRole("textbox", { name: "配置内容" });
    fireEvent.change(editor, { target: { value: "需要保留的草稿" } });
    vi.mocked(readProjectConfig).mockRejectedValueOnce("读取被拒绝");
    await user.click(screen.getByRole("button", { name: "载入 project-2" }));
    await user.click(screen.getByRole("button", { name: "放弃修改并读取" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("读取被拒绝"));
    expect((editor as HTMLTextAreaElement).value).toBe("需要保留的草稿");
    expect((screen.getByRole("button", { name: "保存配置" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("草稿 · 待读取项目")).toBeTruthy();
    expect(writeProjectConfig).not.toHaveBeenCalled();
  });
  it("关闭并重开后，旧项目的后台绑定完成不能让新编辑器失效", async () => {
    render(<ProjectsView />);
    fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
    fireEvent.click(await screen.findByRole("button", { name: "核对环境" }));
    const finish = await screen.findByRole("button", { name: "完成项目环境操作" });
    const key = Object.keys(finish).find((k) => k.startsWith("__reactProps$"))!;
    const onFinished = (Reflect.get(finish, key) as { onClick: () => void }).onClick;
    fireEvent.click(screen.getByRole("button", { name: "关闭项目" }));
    fireEvent.click(await screen.findByRole("button", { name: "载入 project-2" }));
    await screen.findByRole("textbox", { name: "配置内容" });
    act(() => onFinished());
    expect(screen.queryByText(/项目环境操作已结束/)).toBeNull();
    expect(screen.getByRole("button", { name: "保存配置" })).toHaveProperty("disabled", false);
  });
  it("环境操作后保留草稿并阻止覆盖外部配置，重新读取后恢复保存", async () => {
    const user = userEvent.setup();
    render(<ProjectsView />);
    await user.click(await screen.findByRole("button", { name: "载入 project-1" }));
    const editor = await screen.findByRole("textbox", { name: "配置内容" });
    fireEvent.change(editor, { target: { value: "保留草稿" } });
    await user.click(screen.getByRole("button", { name: "核对环境" }));
    await user.click(await screen.findByRole("button", { name: "完成项目环境操作" }));
    expect((editor as HTMLTextAreaElement).value).toBe("保留草稿");
    expect((screen.getByRole("button", { name: "保存配置" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(writeProjectConfig).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "重新读取" }));
    await user.click(screen.getByRole("button", { name: "放弃修改并读取" }));
    const reloaded = await screen.findByRole("textbox", { name: "配置内容" });
    expect(readProjectConfig).toHaveBeenLastCalledWith(
      "/work/project-1/mise.toml",
      "/work/project-1",
    );
    expect(reloaded).not.toBe(editor); // 新会话必须清空旧编辑器的撤销历史。
    expect((reloaded as HTMLTextAreaElement).value).toContain('node = "22"');
    expect((screen.getByRole("button", { name: "保存配置" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});

it("先读取同一项目，再进入 AI 子页；切回保留草稿，快捷切到 B 仍须确认", async () => {
  const onOpened = vi.fn();
  const path = projects[0].path;
  const page = render(<ProjectsView onOpened={onOpened} />);
  fireEvent.click(await screen.findByRole("button", { name: "配置 project-1 的 AI 工具" }));
  await screen.findByText("项目 AI · " + path);
  expect(readProjectConfig).toHaveBeenCalledWith(path, path);
  expect(onOpened).toHaveBeenCalledWith(path);
  fireEvent.click(screen.getByRole("button", { name: "准备环境" }));
  const editor = await screen.findByRole("textbox", { name: "配置内容" });
  fireEvent.change(editor, { target: { value: "尚未保存" } });
  fireEvent.click(screen.getByRole("button", { name: "AI 配置" }));
  const next = { path: projects[1].path, stage: "ai" as const };
  page.rerender(<ProjectsView onOpened={onOpened} openRequest={next} />);
  fireEvent.click(await screen.findByRole("button", { name: "取消" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText("项目 AI · " + path)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "准备环境" }));
  expect(editor).toHaveProperty("value", "尚未保存");
  expect(readProjectConfig).toHaveBeenCalledOnce();
  expect(onOpened).not.toHaveBeenCalledWith(next.path);
  page.rerender(<ProjectsView onOpened={onOpened} openRequest={{ ...next }} />);
  fireEvent.click(await screen.findByRole("button", { name: "放弃修改并读取" }));
  await screen.findByText("项目 AI · " + next.path);
  expect(writeProjectConfig).not.toHaveBeenCalled();
});

it("无项目的 AI 深链停在统一项目选择器，读取成功后才显示 AI", async () => {
  render(<ProjectsView openRequest={{ stage: "ai" }} aiKind="skill" />);
  expect(await screen.findByText(/选择并读取一个项目/)).toBeTruthy();
  expect(readProjectConfig).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
  await screen.findByText("项目 AI · " + projects[0].path);
  expect(writeProjectConfig).not.toHaveBeenCalled();
});

it("过期的项目 AI 快捷入口不能替换成其他规范目录", async () => {
  vi.mocked(readProjectConfig).mockResolvedValueOnce({
    path: "/other/mise.toml",
    content: "",
    original: null,
  });
  render(<ProjectsView openRequest={{ path: projects[0].path, stage: "ai" }} />);
  expect((await screen.findByRole("alert")).textContent).toContain("目录已变化");
  expect(screen.queryByText(/项目 AI ·/)).toBeNull();
  expect(writeProjectConfig).not.toHaveBeenCalled();
});

it("最近项目已移动时显示读取错误，不更新最近项目或写入文件", async () => {
  const onOpened = vi.fn();
  vi.mocked(readProjectConfig).mockRejectedValueOnce(new Error("目录不存在"));
  render(<ProjectsView onOpened={onOpened} openRequest={{ path: "/missing" }} />);
  expect((await screen.findByRole("alert")).textContent).toContain("目录不存在");
  expect(onOpened).not.toHaveBeenCalled();
  expect(writeProjectConfig).not.toHaveBeenCalled();
});

describe("项目 AI 目录验收", () => {
  it("普通载入遇到目录变化时，点击读取配置重试也不能接受其他目录", async () => {
    const onOpened = vi.fn();
    const selected = "/work/project-1 ";
    vi.mocked(discoverProjects).mockResolvedValueOnce([{ ...projects[0], path: selected }]);
    vi.mocked(readProjectConfig).mockResolvedValue({
      path: "/other/mise.toml",
      content: "",
      original: null,
    });
    render(<ProjectsView openRequest={{ stage: "ai" }} aiKind="skill" onOpened={onOpened} />);
    await screen.findByText(/选择并读取一个项目/);
    fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
    expect((await screen.findByRole("alert")).textContent).toContain("会话目录已变化");
    fireEvent.click(screen.getByRole("button", { name: "读取配置" }));
    expect((await screen.findByRole("alert")).textContent).toContain("会话目录已变化");
    expect(readProjectConfig).toHaveBeenCalledTimes(2);
    expect(readProjectConfig).toHaveBeenLastCalledWith(selected, selected);
    expect(onOpened).not.toHaveBeenCalled();
    expect(screen.queryByText(/项目 AI ·/)).toBeNull();
  });
  it("最近项目的普通入口遇到目录变化也要保留草稿并解除旧保存目标", async () => {
    const onOpened = vi.fn();
    const page = render(<ProjectsView onOpened={onOpened} />);
    fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
    const editor = await screen.findByRole("textbox", { name: "配置内容" });
    fireEvent.change(editor, { target: { value: "需要保留" } });
    onOpened.mockClear();
    vi.mocked(readProjectConfig).mockResolvedValueOnce({
      path: "/other/mise.toml",
      content: "wrong",
      original: null,
    });
    page.rerender(<ProjectsView onOpened={onOpened} openRequest={{ path: projects[1].path }} />);
    fireEvent.click(await screen.findByRole("button", { name: "放弃修改并读取" }));
    expect((await screen.findByRole("alert")).textContent).toContain("会话目录已变化");
    expect(editor).toHaveProperty("value", "需要保留");
    expect(screen.getByRole("button", { name: "保存配置" })).toHaveProperty("disabled", true);
    expect(onOpened).not.toHaveBeenCalled();
    expect(writeProjectConfig).not.toHaveBeenCalled();
  });
  it("手动输入文件路径仍可由原生端解析", async () => {
    vi.mocked(readProjectConfig).mockResolvedValueOnce({
      path: "/work/manual/mise.toml",
      content: "",
      original: null,
    });
    render(<ProjectsView openRequest={{ stage: "ai" }} />);
    await screen.findByText(/选择并读取一个项目/);
    fireEvent.change(screen.getByLabelText("项目目录或配置文件"), {
      target: { value: "./manual/.tool-versions" },
    });
    fireEvent.click(screen.getByRole("button", { name: "读取配置" }));
    await screen.findByText("项目 AI · /work/manual");
    expect(readProjectConfig).toHaveBeenCalledWith("./manual/.tool-versions", undefined);
  });

  const disk = "C:\\Users\\Demo\\Projects\\TestA";
  const extended = "\\\\?\\" + disk;
  const unc = "\\\\server\\repo\\TestA";
  const extendedUnc = "\\\\?\\UNC\\server\\repo\\TestA";

  it.each([
    ["普通载入保留同一项目", false, "/work/A", "/work/A", true],
    ["普通载入拒绝目录变更", false, "/work/A", "/work/B", false],
    ["专用入口拒绝目录变更", true, "/work/A", "/work/B", false],
    ["专用入口接受同一 Windows 盘符路径", true, disk, extended, true],
    ["专用入口接受同一 Windows UNC 路径", true, unc, extendedUnc, true],
    ["专用入口接受一致的扩展路径", true, extended, extended, true],
    ["专用入口拒绝不同的 Windows 目录", true, disk, extended + "-other", false],
  ] as const)("%s", async (_name, shortcut, requested, actual, allowed) => {
    const onOpened = vi.fn();
    vi.mocked(discoverProjects).mockResolvedValueOnce([{ ...projects[0], path: requested }]);
    const filename = actual.startsWith("/") ? "/mise.toml" : "\\mise.toml";
    vi.mocked(readProjectConfig).mockResolvedValueOnce({
      path: actual + filename,
      original: "",
      content: "",
    });
    render(<ProjectsView openRequest={{ stage: "ai" }} aiKind="skill" onOpened={onOpened} />);
    await screen.findByText(/选择并读取一个项目/);
    const name = shortcut ? "配置 project-1 的 AI 工具" : "载入 project-1";
    fireEvent.click(await screen.findByRole("button", { name }));
    await waitFor(() => {
      expect(screen.queryByRole("alert") || screen.queryByText(/项目 AI ·/)).toBeTruthy();
    });
    expect(readProjectConfig).toHaveBeenCalledWith(requested, requested);
    expect(writeProjectConfig).not.toHaveBeenCalled();
    expect(installAllProject).not.toHaveBeenCalled();
    if (allowed) {
      expect(screen.queryByRole("alert")?.textContent).toBeUndefined();
      expect(screen.queryByText(/项目 AI ·/)).toBeTruthy();
      expect(onOpened).toHaveBeenCalled();
    } else {
      expect(onOpened).not.toHaveBeenCalled();
      expect(screen.queryByText(/项目 AI ·/)).toBeNull();
      expect(screen.queryByRole("alert")).toBeTruthy();
    }
  });
});

it("explicitly reviews the loaded configuration against the draft without exporting, reading again, or saving", async () => {
  vi.mocked(readProjectConfig).mockResolvedValue({
    path: "/work/project-1/mise.toml",
    content: '[env]\nSECRET = "fixture-original-value"',
    original: '[env]\nSECRET = "fixture-original-value"',
  });
  render(<ProjectsView />);
  const name = (value: string) => screen.getByRole("button", { name: value });
  fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
  const editor = await screen.findByRole("textbox", { name: "配置内容" });
  fireEvent.change(editor, { target: { value: '[env]\nSECRET = "fixture-draft-value"' } });
  const reads = vi.mocked(readProjectConfig).mock.calls.length;
  fireEvent.click(name("复核草稿变更"));
  const review = screen.getByRole("region", { name: "草稿变更复核" });
  expect(review.textContent).toContain("第 2 行");
  expect(review.textContent).not.toContain("fixture-original-value");
  expect(review.textContent).not.toContain("fixture-draft-value");
  const reveal = name("显示配置文本（可能含敏感值）");
  const key = Object.keys(reveal).find((prop) => prop.startsWith("__reactProps$"))!;
  const retained = (Reflect.get(reveal, key) as { onClick: () => void }).onClick;
  fireEvent.click(reveal);
  expect(review.textContent).toContain("fixture-original-value");
  expect(review.textContent).toContain("fixture-draft-value");
  const hide = name("隐藏配置文本");
  const hideKey = Object.keys(hide).find((prop) => prop.startsWith("__reactProps$"))!;
  const oldHide = (Reflect.get(hide, hideKey) as { onClick: () => void }).onClick;
  fireEvent.click(hide);
  act(() => {
    oldHide();
    retained();
  });
  expect(review.textContent).not.toContain("fixture-original-value");
  expect(review.textContent).not.toContain("fixture-draft-value");

  fireEvent.change(editor, { target: { value: '[env]\nSECRET = "fixture-later-value"' } });
  fireEvent.click(name("复核草稿变更"));
  act(() => retained());
  expect(review.textContent).not.toContain("fixture-original-value");
  expect(review.textContent).not.toContain("fixture-later-value");
  expect(vi.mocked(readProjectConfig)).toHaveBeenCalledTimes(reads);
  expect(writeProjectConfig).not.toHaveBeenCalled();
});

it("reviews two exact loaded declarations only after explicit action and retires an edited frame", async () => {
  const body = '[tools]\nnode = "22.1.0"\npython = "3.13.1"';
  vi.mocked(readProjectConfig).mockResolvedValue({
    path: "/work/project-1/mise.toml",
    original: body,
    content: body,
  });
  let done: ((rows: { name: string; version: string }[]) => void) | undefined;
  vi.mocked(presetParseTools).mockImplementation(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  const rows = [
    { name: "node", version: "22.1.0" },
    { name: "python", version: "3.13.1" },
  ];
  render(<ProjectsView />);
  fireEvent.click(await screen.findByRole("button", { name: "载入 project-1" }));
  const start = async () =>
    fireEvent.click(await screen.findByRole("button", { name: "复核项目配方草稿" }));
  expect(presetParseTools).not.toHaveBeenCalled();
  await start();
  const editor = await screen.findByRole("textbox", { name: "配置内容" });
  fireEvent.change(editor, { target: { value: body + "\n# change" } });
  await act(async () => done?.(rows));
  expect(screen.queryByText(/Node.js：22.1.0/)).toBeNull();
  fireEvent.change(editor, { target: { value: body } });
  await start();
  await act(async () => done?.(rows));
  expect(screen.getByText("Node.js：22.1.0；Python：3.13.1")).toBeTruthy();
  vi.mocked(readProjectConfig).mockResolvedValueOnce({
    path: "/work/project-2/mise.toml",
    original: '\u00a0[tools]\nnode = "22.1.0"',
    content: '\u00a0[tools]\nnode = "22.1.0"',
  });
  fireEvent.click(screen.getByRole("button", { name: "关闭项目" }));
  fireEvent.click(await screen.findByRole("button", { name: "载入 project-2" }));
  await start();
  expect(screen.getByText(/声明有歧义或超出核对范围/)).toBeTruthy();
  expect(screen.queryByText(/Python：未声明/)).toBeNull();
  expect(presetParseTools).toHaveBeenCalledTimes(2);

  vi.mocked(readProjectConfig).mockResolvedValueOnce({
    path: "/work/project-3/mise.toml",
    original: '[tools]\nnode = "22.1.0"',
    content: '[tools]\nnode = "22.1.0"',
  });
  fireEvent.click(screen.getByRole("button", { name: "关闭项目" }));
  fireEvent.click(await screen.findByRole("button", { name: "载入 project-3" }));
  await start();
  expect(screen.queryByText(/Python：未声明/)).toBeNull();
  await act(async () => done?.(rows.slice(0, 1)));
  expect(screen.getByText("Node.js：22.1.0；Python：未声明")).toBeTruthy();
  expect(readProjectConfig).toHaveBeenCalledTimes(3);
  expect(writeProjectConfig).not.toHaveBeenCalled();
  expect(installAllProject).not.toHaveBeenCalled();
});
