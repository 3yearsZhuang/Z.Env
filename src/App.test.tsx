// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Navigate, ToolRequest } from "./lib/nav";
import { allModules, Modules } from "./lib/modules";
import App from "./App";
import { useState } from "react";
import { SearchBinding } from "./components/WorkspaceSearch";
vi.mock("./logger", () => ({ initLogger: vi.fn(), logInfo: vi.fn() }));
vi.mock("./components/TaskPanel", () => ({ default: () => null }));
vi.mock("./components/Dashboard", () => ({
  default: ({ onNavigate }: { onNavigate: Navigate }) => (
    <button onClick={() => onNavigate("software")}>旧软件跳转</button>
  ),
}));
vi.mock("./components/EnvironmentView", () => ({
  default: ({ toolRequest }: { toolRequest: ToolRequest }) => {
    const [value, change] = useState("");
    return (
      <div>
        {toolRequest.pane} 请求 {toolRequest.id} {toolRequest.search}
        {toolRequest.pane === "software" && (
          <SearchBinding
            scope="software"
            label="搜索软件样例"
            placeholder="软件名"
            value={value}
            change={change}
          />
        )}
      </div>
    );
  },
}));
vi.mock("./components/ProjectsView", () => ({
  default: ({
    openRequest,
    aiKind,
  }: {
    openRequest?: { path?: string; stage?: string };
    aiKind?: string;
  }) =>
    openRequest?.stage === "ai" && !openRequest.path ? (
      <div>项目 AI 分类 {aiKind}</div>
    ) : (
      <div>打开 {openRequest?.path}</div>
    ),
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

function openDrawer() {
  const button = screen.getByRole("button", { name: "打开导航" });
  fireEvent.click(button);
  return within(screen.getByRole("dialog", { name: "导航" }));
}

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

it.each(["0", "1"])("深色主题跨重载保留，旧侧栏偏好 %s 不再创建常驻导航", (value) => {
  localStorage.setItem("zenv-sidebar-collapsed", value);
  const page = render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "环境" }));
  expect(document.querySelector(".sidebar")).toBeNull();
  const drawer = openDrawer();
  fireEvent.click(drawer.getByRole("button", { name: "深色" }));
  fireEvent.click(drawer.getByRole("button", { name: "收起导航" }));
  page.unmount();
  render(<App />);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "环境" }));
  expect(document.querySelector(".sidebar")).toBeNull();
  expect(openDrawer().getByRole("button", { name: "深色" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
});

it("切换页面沿用唯一时钟和顶部胶囊；主动开合导航，快捷键不穿透其他弹窗", async () => {
  render(<App />);
  const clock = document.querySelector("time.overview-clock");
  expect(clock).toBeTruthy();
  const nav = screen.getByRole("navigation", { name: "常用页面" });
  const trigger = screen.getByRole("button", { name: "打开导航" });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(within(nav).getByRole("button", { name: "项目" }));
  expect(document.querySelectorAll("time.overview-clock")).toHaveLength(1);
  expect(document.querySelector("time.overview-clock")).toBe(clock);
  expect(screen.getByRole("navigation", { name: "常用页面" })).toBe(nav);
  expect(within(nav).getByRole("button", { name: "项目" }).getAttribute("aria-current")).toBe(
    "page",
  );
  expect(document.querySelector(".sidebar")).toBeNull();
  trigger.focus();
  fireEvent.keyDown(window, { key: "b", metaKey: true });
  expect(screen.getByRole("dialog", { name: "导航" })).toBeTruthy();
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(window, { key: "b", metaKey: true });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  fireEvent.click(screen.getByRole("button", { name: "外观" }));
  fireEvent.keyDown(window, { key: "b", ctrlKey: true });
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.getByRole("dialog", { name: "外观" })).toBeTruthy();
});

it("左上角图标是唯一导航入口，点击图标打开，按 Escape 后焦点返回图标", async () => {
  render(<App />);
  const trigger = screen.getByRole("button", { name: "打开导航" });
  const icon = document.querySelector(".overview-brand img");
  expect(icon?.closest("button")).toBe(trigger);
  expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
  expect(trigger.getAttribute("aria-keyshortcuts")).toBe("Control+B Meta+B");
  fireEvent.click(icon!);
  const drawer = screen.getByRole("dialog", { name: "导航" });
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(drawer, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
});

it("侧栏不再含独立搜索入口；页面搜索关闭后还原焦点", async () => {
  render(<App />);
  const drawer = openDrawer();
  expect(drawer.queryByRole("button", { name: "快速跳转" })).toBeNull();
  fireEvent.keyDown(drawer.getByRole("button", { name: "收起导航" }), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "导航" })).toBeNull());
  const trigger = screen.getByRole("button", { name: "快速跳转" });
  fireEvent.click(trigger);
  fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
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
  await screen.findByText("software 请求 1");
  expect(document.querySelector(".sidebar")).toBeNull();
  expect(screen.getByRole("button", { name: "环境" }).getAttribute("aria-current")).toBe(
    "location",
  );
  const drawer = openDrawer();
  for (const [group, labels] of Object.entries({
    本机环境: ["软件安装", "运行时版本", "环境变量", "预设与快照"],
    项目: ["项目配置"],
    系统维护: ["环境体检", "服务与容器", "缓存清理", "操作历史"],
  })) {
    const section = drawer.getByRole("group", { name: group });
    expect([...section.querySelectorAll("button")].map((b) => b.textContent)).toEqual(labels);
  }
  expect(drawer.getByRole("button", { name: "软件安装" }).getAttribute("aria-current")).toBe(
    "page",
  );
  fireEvent.click(screen.getByRole("button", { name: "环境变量" }));
  await screen.findByText("env 请求 2");
  expect(screen.queryByRole("dialog")).toBeNull();
  openDrawer();
  expect(document.querySelectorAll('.nav-drawer [aria-current="page"]')).toHaveLength(1);
  expect(screen.getByRole("button", { name: "环境变量" }).getAttribute("aria-current")).toBe(
    "page",
  );
});

it.each([
  ["Docker", "服务与容器", "运维分类 docker"],
  ["context", "服务与容器", "运维分类 containers"],
  ["缓存清理", "缓存清理", "运维分类 caches"],
  ["Skills", "项目配置", "项目 AI 分类 skill"],
  ["提示词", "项目配置", "项目 AI 分类 prompt"],
  ["MCP", "项目配置", "项目 AI 分类 mcp"],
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
  expect(document.querySelector(".sidebar")).toBeNull();
  expect(openDrawer().getByRole("button", { name: label }).getAttribute("aria-current")).toBe(
    "page",
  );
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
  expect(openDrawer().getByRole("button", { name: "项目配置" }).getAttribute("aria-current")).toBe(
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
  expect(screen.getByRole("button", { name: "容器" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(screen.getByRole("button", { name: "概览" }));
  expect(screen.getByRole("button", { name: "概览" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("navigation", { name: "常用页面" })).toBeTruthy();
});

it("概览的外观面板保留主题和插画偏好", () => {
  const page = render(<App />);
  expect(document.querySelector(".overview.illustrated")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "外观" }));
  fireEvent.click(screen.getByRole("button", { name: "深色" }));
  fireEvent.click(screen.getByRole("switch", { name: "显示背景图片" }));
  expect(document.querySelector(".overview.illustrated")).toBeNull();
  page.unmount();
  render(<App />);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  expect(document.querySelector(".overview.illustrated")).toBeNull();
});

it("主色与强调色可独立选用及恢复，刷新后保留", () => {
  let page = render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "外观" }));
  fireEvent.change(screen.getByLabelText("主色"), { target: { value: "#000000" } });
  fireEvent.change(screen.getByLabelText("强调色"), { target: { value: "#ff1212" } });
  page.unmount();
  page = render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "外观" }));
  expect((screen.getByLabelText("主色") as HTMLInputElement).value).toBe("#000000");
  expect((screen.getByLabelText("强调色") as HTMLInputElement).value).toBe("#ff1212");
  expect(document.documentElement.style.getPropertyValue("--primary-foreground")).toBe("#ffffff");
  fireEvent.click(screen.getByRole("button", { name: "恢复默认主色" }));
  expect(localStorage.getItem("zenv-custom-primary")).toBeNull();
  expect(document.documentElement.style.getPropertyValue("--zenv-accent")).toBe("#ff1212");
  fireEvent.click(screen.getByRole("button", { name: "恢复默认强调色" }));
  expect(localStorage.getItem("zenv-custom-accent")).toBeNull();
  expect(document.documentElement.style.getPropertyValue("--zenv-accent")).toBe("");
  page.unmount();
});

it("页面标题在时钟区，局部筛选复用唯一搜索框且不影响全局跳转", async () => {
  render(<App />);
  fireEvent.click(openDrawer().getByRole("button", { name: "软件安装" }));
  const title = screen.getByRole("heading", { level: 1, name: "软件安装" });
  expect(title.closest(".overview-start")).not.toBeNull();
  expect(screen.queryByRole("searchbox")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "快速跳转" }));
  const field = screen.getByRole("combobox", { name: "搜索软件样例" });
  expect(document.activeElement).toBe(field);
  fireEvent.change(field, { target: { value: "node" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getByText("当前筛选：node")).toBeTruthy();
  fireEvent.keyDown(window, { key: "k", ctrlKey: true });
  const global = screen.getByRole("combobox", { name: "搜索页面和工具" });
  expect(document.activeElement).toBe(global);
  fireEvent.click(screen.getByRole("button", { name: "当前页" }));
  expect((screen.getByRole("combobox", { name: "搜索软件样例" }) as HTMLInputElement).value).toBe(
    "node",
  );
  fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
  expect(screen.queryByText("当前筛选：node")).toBeNull();
});

it("完整名称可从快速跳转直达真实设置分区，侧栏不重复新入口", async () => {
  render(<App />);
  const drawer = openDrawer();
  expect(drawer.getAllByRole("button", { name: "设置" })).toHaveLength(1);
  expect(drawer.queryByRole("button", { name: "通用" })).toBeNull();
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  for (const [query, label] of [
    ["开机自启", "通用"],
    ["检查更新", "通用"],
    ["功能模块", "功能模块"],
  ]) {
    fireEvent.click(screen.getByRole("button", { name: "快速跳转" }));
    const field = screen.getByRole("combobox", { name: "搜索页面和工具" });
    fireEvent.change(field, { target: { value: query } });
    expect(screen.getByRole("option", { name: new RegExp("^" + label) })).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
  }
});

it("顶栏不再单列 AI，项目入口保留", () => {
  render(<App />);
  const capsule = within(screen.getByRole("navigation", { name: "常用页面" }));
  expect(capsule.getByRole("button", { name: "项目" })).toBeTruthy();
  expect(capsule.queryByRole("button", { name: "AI 工作区" })).toBeNull();
});
