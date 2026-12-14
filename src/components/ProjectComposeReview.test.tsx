// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { allModules, Modules } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import { checkProjectServices } from "../api/projectServices";
import ProjectReadiness from "./ProjectReadiness";
import ProjectsView from "./ProjectsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./TomlEditor", () => ({ default: () => null }));
vi.mock("./PresetLibrary", () => ({ default: () => null }));

const path = "/work/甲/同名";
const other = "/work/乙/同名";
const command = "docker_project_services";
const check = "核对 Compose 服务";
const now = 1_780_000_000_000;
const request = { path };
const navigate = vi.fn();
const receipt = (projectDirectory = path) => ({
  projectDirectory,
  configFile: "compose.yaml",
  observedAt: now,
  states: { running: 2, exited: 1 },
});
const commands = () => vi.mocked(invoke).mock.calls.map(([cmd]) => cmd);
const probes = () => commands().filter((cmd) => cmd === command);
const modal = () => within(screen.getByRole("dialog"));
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
function pending() {
  let finish!: (value: unknown) => void;
  const wait = new Promise((resolve) => {
    finish = resolve;
  });
  vi.mocked(invoke).mockReturnValueOnce(wait);
  click(check);
  return async () => {
    await act(async () => finish(receipt()));
  };
}

let enabled = allModules;
let files: string[];
beforeEach(() => {
  vi.resetAllMocks();
  enabled = allModules;
  files = ["compose.yaml"];
  vi.spyOn(Date, "now").mockReturnValue(now);
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const dir = (args as { path?: string } | undefined)?.path ?? path;
    if (cmd === "discover_projects") return [];
    if (cmd === "read_project_config")
      return { path: dir + "/mise.toml", content: "", original: null };
    if (cmd === "project_readiness") {
      const data = demoReadiness(
        { path: dir, tools: ["node"], hasMiseToml: true },
        { node: "22" },
        enabled,
      );
      data.domains.find((item) => item.domain === "containers")!.evidence = files;
      return data;
    }
    if (cmd === command) return receipt(dir);
    throw Error("unexpected " + cmd);
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function catalog(platform: string) {
  return {
    platform,
    schemaVersion: 1 as const,
    revision: 1,
    firstRun: false,
    enabled,
    modules: [],
  };
}
function page(directory = path, active = true, preview = false, platform = "macos") {
  return (
    <Modules.Provider
      value={{ enabled, preview, catalog: platform ? catalog(platform) : undefined }}
    >
      <ProjectReadiness directory={directory} active={active} dirty={false} navigate={navigate} />
    </Modules.Provider>
  );
}

async function expand() {
  fireEvent.click(await screen.findByText("项目体检"));
  await screen.findByRole("button", { name: "查看本机容器" });
}

it("从项目体检点击才核对，保留原跳转，核对只发当前绝对目录，不登记也不签发计划", async () => {
  render(
    <Modules.Provider value={{ enabled, catalog: catalog("macos") }}>
      <ProjectsView openRequest={request} onNavigate={navigate} />
    </Modules.Provider>,
  );
  await expand();
  expect(commands()).toEqual(["discover_projects", "read_project_config", "project_readiness"]);
  click("查看本机容器");
  expect(navigate).toHaveBeenCalledWith("docker");
  expect(probes()).toHaveLength(0);
  click(check);
  const dialog = modal();
  expect(await dialog.findByText("匹配的容器线索：3 个")).toBeTruthy();
  expect(dialog.getByText("运行中 2 · 已退出 1")).toBeTruthy();
  expect(dialog.getByText(path + "/compose.yaml")).toBeTruthy();
  expect(dialog.getByText(/不能证明项目归属、配置已加载或服务健康/)).toBeTruthy();
  expect(dialog.queryByRole("button", { name: /启停|启动|清理|登记|停止|重启/ })).toBeNull();
  expect(vi.mocked(invoke).mock.calls.slice(-1)[0]).toEqual([command, { path }]);
  click("完成");
  expect(screen.queryByRole("region", { name: "开发会话" })).toBeNull();
  expect(commands()).toEqual([
    "discover_projects",
    "read_project_config",
    "project_readiness",
    command,
  ]);
});

it("准备开发不探测；只有容器模块也可查。区分无法核对和零匹配，不转发 CLI 错误", async () => {
  enabled = { ...allModules, development: false, ai: false, maintenance: false };
  files = ["Dockerfile", "docker-compose.yml"];
  render(page());
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "准备开发" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  click("准备开发");
  const row = await modal().findByRole("button", { name: check });
  expect(commands()).toEqual(["project_readiness", "project_readiness"]);
  vi.mocked(invoke).mockRejectedValueOnce("PRIVATE endpoint");
  fireEvent.click(row);
  expect((await modal().findByRole("alert")).textContent).toContain("无法核对");
  expect(modal().queryByText(/PRIVATE|没有匹配/)).toBeNull();
  vi.mocked(invoke).mockResolvedValueOnce({
    ...receipt(),
    configFile: "docker-compose.yml",
    states: {},
  });
  click("重新核对");
  expect(await modal().findByText(/没有匹配的容器线索/)).toBeTruthy();
  click("返回准备清单");
  expect(modal().getByRole("button", { name: check })).toBeTruthy();
  click("返回项目");
  expect(commands()).toEqual(["project_readiness", "project_readiness", command, command]);
});

it.each([
  ["Dockerfile"],
  [".devcontainer/devcontainer.json"],
  ["nested/compose.yaml"],
  ["compose.yaml · 未确认"],
  ["compose.yml", "docker-compose.yaml"],
])("不把 %s 等非唯一线索当作可查询文件", async (...markers) => {
  files = markers;
  render(page());
  await expand();
  expect(screen.queryByRole("button", { name: check })).toBeNull();
  expect(probes()).toHaveLength(0);
});

it("浏览器示例不开放入口，停用或离开后迟到响应不能恢复，重新启用不自动探测", async () => {
  const { rerender } = render(page(path, true, true));
  await expand();
  expect(screen.queryByRole("button", { name: check })).toBeNull();
  rerender(page());
  for (const reason of ["disabled", "inactive"]) {
    await screen.findByRole("button", { name: check });
    const finish = pending();
    expect(modal().getByText(/正在核对本机/)).toBeTruthy();
    if (reason === "disabled") enabled = { ...allModules, containers: false };
    rerender(page(path, reason !== "inactive"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: check })).toBeNull();
    enabled = allModules;
    rerender(page());
    await screen.findByRole("button", { name: check });
    await finish();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/匹配的容器线索/)).toBeNull();
  }
  expect(probes()).toHaveLength(2);
});

it("切换到同名项目、关闭后重新核对，均丢弃上一次迟到的结果", async () => {
  const { rerender } = render(page());
  await expand();
  const first = pending();
  rerender(page(other));
  await screen.findByRole("button", { name: check });
  expect(screen.queryByRole("dialog")).toBeNull();
  const second = pending();
  click("完成");
  vi.mocked(invoke).mockResolvedValueOnce({ ...receipt(other), states: { paused: 1 } });
  click(check);
  await modal().findByText("已暂停 1");
  await first();
  await second();
  expect(modal().getByText(other + "/compose.yaml")).toBeTruthy();
  expect(modal().getByText("已暂停 1")).toBeTruthy();
  expect(modal().queryByText(/运行中/)).toBeNull();
  expect(probes()).toHaveLength(3);
});

it("拒绝过期、跨目录、跨文件、越界、未知状态和夹带标签或计划的响应", async () => {
  for (const change of [
    { projectDirectory: other },
    { configFile: "compose.yml" },
    { observedAt: now - 1 },
    { observedAt: now + 1 },
    { states: { running: 0 } },
    { states: { running: -1 } },
    { states: { paused: 1.5 } },
    { states: { fake: 1 } },
    { states: { running: 2048, created: 1 } },
    { states: [] },
    { planId: "PRIVATE" },
    { labels: ["PRIVATE"] },
  ]) {
    vi.mocked(invoke).mockResolvedValueOnce({ ...receipt(), ...change });
    await expect(checkProjectServices(path, "compose.yaml")).rejects.toThrow(/不完整或已过期/);
  }
  vi.mocked(Date.now)
    .mockReturnValueOnce(now)
    .mockReturnValueOnce(now + 40001);
  await expect(checkProjectServices(path, "compose.yaml")).rejects.toThrow(/不完整或已过期/);
});

it("仅 macOS 与 Linux 原生模块可见；Windows、浏览器、未知及缺少平台信息时保留旧入口", async () => {
  const { rerender } = render(page(path, true, false, "linux"));
  await expand();
  expect(screen.getByRole("button", { name: check })).toBeTruthy();
  for (const platform of ["windows", "browser", "freebsd", ""]) {
    rerender(page(path, true, false, platform));
    expect(screen.queryByRole("button", { name: check })).toBeNull();
    expect(screen.getByRole("button", { name: "查看本机容器" })).toBeTruthy();
  }
  expect(probes()).toHaveLength(0);
});
