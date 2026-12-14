// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Navigate, ToolRequest } from "./lib/nav";
import { allModules, Modules } from "./lib/modules";
import App from "./App";
vi.mock("./logger", () => ({ initLogger: vi.fn(), logInfo: vi.fn() }));
vi.mock("./components/TaskPanel", () => ({ default: () => null }));
vi.mock("./components/Dashboard", () => ({
  default: ({ onNavigate, openSearch }: { onNavigate: Navigate; openSearch: () => void }) => (
    <>
      <button onClick={() => onNavigate("software")}>旧软件跳转</button>
      <button onClick={openSearch}>快速跳转</button>
    </>
  ),
}));
vi.mock("./components/EnvironmentView", () => ({
  default: ({ toolRequest }: { toolRequest: ToolRequest }) => (
    <div>
      {toolRequest.pane} 请求 {toolRequest.id} {toolRequest.search}
    </div>
  ),
}));
vi.mock("./components/ProjectsView", () => ({
  default: ({ openRequest }: { openRequest?: { path: string } }) => (
    <div>打开 {openRequest?.path}</div>
  ),
}));
vi.mock("./components/AiWorkspace", () => ({
  default: ({ kind }: { kind: string }) => <div>AI 分类 {kind}</div>,
}));
vi.mock("./components/ServicesCachesView", () => ({
  default: ({ section }: { section: string }) => <div>运维分类 {section}</div>,
}));
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove("dark");
  delete document.body.dataset.theme;
});

it("快速跳转可用键盘筛选、重复定位工具，取消时恢复原先焦点", async () => {
  render(<App />);
  const launcher = screen.getByRole("button", { name: "快速跳转" });
  launcher.focus();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const search = screen.getByRole("combobox", { name: "搜索页面和工具" });
  expect(document.activeElement).toBe(search);
  fireEvent.keyDown(search, { key: "ArrowDown" });
  expect(search.getAttribute("aria-activedescendant")).toBe("jump-1");
  fireEvent.change(search, { target: { value: "xyz404" } });
  expect(screen.getByRole("status").textContent).toContain("没有匹配");
  fireEvent.keyDown(search, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(launcher));
  for (const id of [1, 2]) {
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const input = screen.getByRole("combobox");
    fireEvent.change(input, { target: { value: "python uv" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText(`python 请求 ${id}`);
    expect(screen.queryByRole("dialog")).toBeNull();
  }
});

it("深色主题和桌面导航折叠设置在重新加载后仍生效", () => {
  const page = render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "环境" }));
  fireEvent.click(screen.getByRole("button", { name: "深色" }));
  fireEvent.click(screen.getByRole("button", { name: "收起导航" }));
  page.unmount();
  render(<App />);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "环境" }));
  expect(screen.getByRole("button", { name: "展开导航" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "切换主题，当前为深色" })).toBeTruthy();
});

it("导航抽屉打开时不覆盖弹窗，关闭后焦点返回移动入口", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(<App />);
  const button = screen.getByRole("button", { name: "打开导航" });
  button.focus();
  fireEvent.click(button);
  const drawer = screen.getByRole("dialog", { name: "导航" });
  fireEvent.keyDown(drawer, { key: "k", ctrlKey: true });
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.keyDown(drawer, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(button));
});
it("侧栏按任务分组，软件安装与环境变量分别高亮", async () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "旧软件跳转" }));
  for (const [group, labels] of Object.entries({
    本机环境: ["软件安装", "运行时版本", "环境变量", "预设与快照"],
    "项目与 AI": ["项目配置", "AI 工作区"],
    系统维护: ["环境体检", "服务与容器", "缓存清理", "操作历史"],
  })) {
    const section = screen.getByRole("group", { name: group });
    expect([...section.querySelectorAll("button")].map((b) => b.textContent)).toEqual(labels);
  }
  await screen.findByText("software 请求 1");
  expect(screen.getByRole("button", { name: "软件安装" }).getAttribute("aria-current")).toBe(
    "page",
  );
  fireEvent.click(screen.getByRole("button", { name: "环境变量" }));
  await screen.findByText("env 请求 2");
  expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  expect(screen.getByRole("button", { name: "环境变量" }).getAttribute("aria-current")).toBe(
    "page",
  );
});

it.each([
  ["Docker", "服务与容器", "运维分类 docker"],
  ["context", "服务与容器", "运维分类 containers"],
  ["缓存清理", "缓存清理", "运维分类 caches"],
  ["Skills", "AI 工作区", "AI 分类 skill"],
  ["提示词", "AI 工作区", "AI 分类 prompt"],
  ["MCP", "AI 工作区", "AI 分类 mcp"],
  ["快照", "预设与快照", "snapshot 请求 1"],
  ["软件", "软件安装", "software 请求 1"],
  ["安装软件", "软件安装", "software 请求 1"],
  ["安装 Python", "软件安装", "software 请求 1 Python"],
  ["install Node.js", "软件安装", "software 请求 1 Node.js"],
  ["切换版本", "运行时版本", "managed 请求 1"],
])("搜索 %s 直接定位目标，同时选中 %s", async (term, label, expected) => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "快速跳转" }));
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: term } });
  fireEvent.keyDown(input, { key: "Enter" });
  await screen.findByText(expected);
  expect(screen.getByRole("button", { name: label }).getAttribute("aria-current")).toBe("page");
});

it("同名最近项目可通过完整路径搜索，回车打开选中目录", async () => {
  localStorage.setItem("zenv:recent-projects", JSON.stringify(["/work/api", "/tests/api"]));
  render(<App />);
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  const search = screen.getByRole("combobox");
  fireEvent.change(search, { target: { value: "api" } });
  expect(screen.getAllByRole("option")).toHaveLength(2);
  fireEvent.change(search, { target: { value: "tests/api" } });
  fireEvent.keyDown(search, { key: "Enter" });
  await screen.findByText("打开 /tests/api");
  expect(screen.getByRole("button", { name: "项目配置" }).getAttribute("aria-current")).toBe(
    "page",
  );
});

it("概览导航只显示已启用的领域，容器入口直接打开 Docker 列表", async () => {
  const enabled = { ...allModules, development: false, ai: false };
  render(
    <Modules.Provider value={{ enabled }}>
      <App />
    </Modules.Provider>,
  );
  expect(screen.queryByRole("button", { name: "环境" })).toBeNull();
  expect(screen.queryByRole("button", { name: "AI 工作区" })).toBeNull();
  expect(screen.getByRole("button", { name: "项目" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "容器" }));
  expect(await screen.findByText("运维分类 docker")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "环境概览" }));
  expect(screen.getByRole("navigation", { name: "常用页面" })).toBeTruthy();
});

it("概览的外观面板保留主题和插画偏好", () => {
  const page = render(<App />);
  expect(document.querySelector(".overview.illustrated")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "外观" }));
  fireEvent.click(screen.getByRole("button", { name: "深色" }));
  fireEvent.click(screen.getByRole("switch", { name: "背景插画" }));
  expect(document.querySelector(".overview.illustrated")).toBeNull();
  page.unmount();
  render(<App />);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(document.querySelector(".overview.illustrated")).toBeNull();
});
