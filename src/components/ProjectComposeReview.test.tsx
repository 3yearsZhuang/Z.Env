// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
const emptyDetails = { status: "complete", health: {}, exits: {} };
const sampledDetails = { ...emptyDetails, inspectedAt: now };
const receipt = (projectDirectory = path) => ({
  projectDirectory,
  configFile: "compose.yaml",
  observedAt: now,
  states: { running: 2, exited: 1 },
  details: { ...sampledDetails, health: { healthy: 1, unhealthy: 1 }, exits: { nonzero: 1 } },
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
  expect(dialog.getByText("运行中容器的健康检查")).toBeTruthy();
  expect(dialog.getByText("通过 1 个")).toBeTruthy();
  expect(dialog.getByText("失败 1 个")).toBeTruthy();
  expect(dialog.getByText("已退出容器的退出码")).toBeTruthy();
  expect(dialog.getByText("非零 1 个")).toBeTruthy();
  expect(dialog.getByText(/不能证明项目归属.*不保证服务可用/)).toBeTruthy();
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

it("键盘退出回到原入口，查看全部容器仅跳转列表，不传递项目、容器或操作参数", async () => {
  const user = userEvent.setup();
  render(page());
  await expand();
  const trigger = screen.getByRole("button", { name: check });
  trigger.focus();
  await user.keyboard("{Enter}");
  await modal().findByText("失败 1 个");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(navigate).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  const viewAll = await modal().findByRole("button", { name: "查看全部本机容器" });
  viewAll.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(navigate.mock.calls).toEqual([["docker"]]));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(commands()).toEqual(["project_readiness", command, command]);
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
    details: emptyDetails,
  });
  click("重新核对");
  expect(await modal().findByText(/没有匹配的容器线索/)).toBeTruthy();
  expect(modal().queryByText("运行中容器的健康检查")).toBeNull();
  click("返回准备清单");
  expect(modal().getByRole("button", { name: check })).toBeTruthy();
  click("返回项目");
  expect(commands()).toEqual(["project_readiness", "project_readiness", command, command]);
});

it("连接失败时可用键盘进入容器运行时，只跳转，不自动切换上下文或打开容器操作", async () => {
  const user = userEvent.setup();
  enabled = { ...allModules, maintenance: false };
  render(page());
  await expand();
  vi.mocked(invoke).mockRejectedValueOnce("engine");
  click(check);
  expect((await modal().findByRole("alert")).textContent).toContain("无法连接本机 Docker 引擎");
  expect(modal().queryByText(/没有匹配|常规 Compose 文件|查看全部本机容器/)).toBeNull();
  expect(navigate).not.toHaveBeenCalled();
  const link = modal().getByRole("button", { name: "查看容器运行时" });
  link.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(navigate.mock.calls).toEqual([["containers"]]));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(commands()).toEqual(["project_readiness", command]);
});

it("项目文件改名后不展示其他文件的计数，重新读取声明只刷新清单，再次点击才核对", async () => {
  render(page());
  await expand();
  files = ["docker-compose.yml"];
  const renamed = { ...receipt(), configFile: files[0] };
  vi.mocked(invoke).mockResolvedValueOnce(renamed);
  click(check);
  expect((await modal().findByRole("alert")).textContent).toContain("项目目录或 Compose 文件");
  expect(modal().queryByText(/匹配的容器线索|通过 1 个|查看容器运行时/)).toBeNull();
  fireEvent.click(modal().getByRole("button", { name: "重新读取项目声明" }));
  expect(await modal().findByText(/docker-compose.yml/)).toBeTruthy();
  expect(commands()).toEqual(["project_readiness", command, "project_readiness"]);
  vi.mocked(invoke).mockResolvedValueOnce(renamed);
  fireEvent.click(modal().getByRole("button", { name: check }));
  expect(await modal().findByText(path + "/docker-compose.yml")).toBeTruthy();
  expect(await modal().findByText("通过 1 个")).toBeTruthy();
  expect(modal().queryByRole("alert")).toBeNull();
  expect(probes()).toHaveLength(2);
});

it("区分失败阶段，重试时清除旧统计和提示，不展示未知错误原文或拼接的错误码", async () => {
  render(page());
  await expand();
  click(check);
  await modal().findByText("通过 1 个");
  for (const [failure, text, runtime] of [
    ["projectFiles", "常规 Compose 文件", false],
    ["environment", "DOCKER_HOST", false],
    ["client", "无法调用 Docker CLI", true],
    ["context", "本机 Unix 套接字", true],
    ["list", "完整的容器列表", true],
    ["timeout", "请求超时", true],
    ["changed", "引擎发生变化", true],
    ["unavailable", "容器模块", false],
    ["engine PRIVATE", "容器模块", false],
    ["__proto__", "容器模块", false],
    ["constructor", "容器模块", false],
    [{ code: "engine", message: "PRIVATE" }, "容器模块", false],
    [new Error("PRIVATE"), "容器模块", false],
  ] as const) {
    vi.mocked(invoke).mockRejectedValueOnce(failure);
    click("重新核对");
    expect(modal().queryByRole("alert")).toBeNull();
    expect((await modal().findByRole("alert")).textContent).toContain(text);
    expect(!!modal().queryByRole("button", { name: "查看容器运行时" })).toBe(runtime);
    expect(modal().queryByText(/PRIVATE|通过 1 个|非零 1 个|没有匹配/)).toBeNull();
  }
  vi.mocked(invoke).mockResolvedValueOnce({ ...receipt(), observedAt: now - 1 });
  click("重新核对");
  expect((await modal().findByRole("alert")).textContent).toContain("不完整或已过期");
  click("重新核对");
  await modal().findByText("通过 1 个");
  expect(modal().queryByRole("alert")).toBeNull();
  expect(navigate).not.toHaveBeenCalled();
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
  vi.mocked(invoke).mockResolvedValueOnce({
    ...receipt(other),
    states: { paused: 1 },
    details: emptyDetails,
  });
  click(check);
  await modal().findByText("已暂停 1");
  await first();
  await second();
  expect(modal().getByText(other + "/compose.yaml")).toBeTruthy();
  expect(modal().getByText("已暂停 1")).toBeTruthy();
  expect(modal().queryByText(/详情时间/)).toBeNull();
  expect(modal().queryByText(/运行中/)).toBeNull();
  expect(modal().queryByText("通过 1 个")).toBeNull();
  expect(probes()).toHaveLength(3);
});

it("运行中未报告和启动中均不算通过，重新核对后只展示当前结果", async () => {
  render(page());
  await expand();
  vi.mocked(invoke).mockResolvedValueOnce({
    ...receipt(),
    details: { ...sampledDetails, health: { starting: 1, unreported: 1 }, exits: { zero: 1 } },
  });
  click(check);
  expect(await modal().findByText("启动中 1 个")).toBeTruthy();
  expect(modal().getByText("未报告 1 个")).toBeTruthy();
  expect(modal().getByText("为零 1 个")).toBeTruthy();
  expect(modal().queryByText(/通过 \d|失败 \d/)).toBeNull();

  vi.mocked(invoke).mockResolvedValueOnce({
    ...receipt(),
    states: { exited: 2 },
    details: { ...sampledDetails, exits: { zero: 1, nonzero: 1 } },
  });
  click("重新核对");
  expect(await modal().findByText("非零 1 个")).toBeTruthy();
  expect(modal().queryByText(/运行中|启动中|未报告/)).toBeNull();
  expect(probes()).toHaveLength(2);
});

it("详情不可用或超限时保留状态快照，隐藏旧结果，重试后恢复完整核对", async () => {
  render(page());
  await expand();
  click(check);
  expect(await modal().findByText("失败 1 个")).toBeTruthy();
  vi.mocked(invoke).mockResolvedValueOnce({ ...receipt(), details: { status: "unavailable" } });
  click("重新核对");
  expect(await modal().findByText(/无法完整核对容器详情/)).toBeTruthy();
  expect(modal().getByText("运行中 2 · 已退出 1")).toBeTruthy();
  expect(modal().queryByText(/失败 1 个|非零 1 个|没有匹配/)).toBeNull();

  vi.mocked(invoke).mockResolvedValueOnce({
    ...receipt(),
    states: { running: 64, exited: 1 },
    details: { status: "tooMany", limit: 64 },
  });
  click("重新核对");
  expect(await modal().findByText(/超过 64 个/)).toBeTruthy();
  expect(modal().getByText("运行中 64 · 已退出 1")).toBeTruthy();
  expect(modal().queryByText("运行中容器的健康检查")).toBeNull();

  vi.mocked(invoke).mockResolvedValueOnce({
    ...receipt(),
    states: { running: 64, paused: 4 },
    details: { ...sampledDetails, health: { healthy: 64 } },
  });
  click("重新核对");
  expect(await modal().findByText("通过 64 个")).toBeTruthy();
  expect(modal().queryByText(/超过 64|已退出容器的退出码/)).toBeNull();
  expect(probes()).toHaveLength(4);
});

it("列表与详情分别标记读取时间，核对失败后不沿用上一次的详情时间", async () => {
  render(page());
  await expand();
  const report = receipt();
  const inspectedAt = now + 2_000;
  vi.mocked(invoke).mockImplementationOnce(async () => {
    vi.mocked(Date.now).mockReturnValue(inspectedAt);
    return { ...report, details: { ...report.details, inspectedAt } };
  });
  click(check);
  const dialog = modal();
  expect((await dialog.findByText(/列表时间/)).getAttribute("datetime")).toBe(
    new Date(now).toISOString(),
  );
  expect(dialog.getByText(/详情时间/).getAttribute("datetime")).toBe(
    new Date(inspectedAt).toISOString(),
  );
  vi.mocked(invoke).mockResolvedValueOnce({
    ...report,
    observedAt: inspectedAt,
    details: { status: "stateChanged" },
  });
  click("重新核对");
  await dialog.findByText(/核对期间容器状态发生变化/);
  expect(dialog.queryByText(/详情时间/)).toBeNull();
});

it("详情时间必须落在列表读取到请求结束之间，未查询时不能附带时间", async () => {
  const report = receipt();
  for (const inspectedAt of [now + 499, now + 1001, now + 500.5, null, NaN]) {
    vi.mocked(Date.now)
      .mockReturnValueOnce(now)
      .mockReturnValueOnce(now + 1000);
    vi.mocked(invoke).mockResolvedValueOnce({
      ...report,
      observedAt: now + 500,
      details: { ...report.details, inspectedAt },
    });
    await expect(checkProjectServices(path, "compose.yaml")).rejects.toThrow(/不完整或已过期/);
  }
  vi.mocked(invoke).mockResolvedValueOnce({
    ...report,
    details: { ...emptyDetails, health: report.details.health, exits: report.details.exits },
  });
  await expect(checkProjectServices(path, "compose.yaml")).rejects.toThrow(/不完整或已过期/);
  vi.mocked(invoke).mockResolvedValueOnce({ ...report, states: {}, details: sampledDetails });
  await expect(checkProjectServices(path, "compose.yaml")).rejects.toThrow(/不完整或已过期/);
});

it("同一批容器的状态变化时只展示原列表，重试后按新状态统计", async () => {
  render(page());
  await expand();
  click(check);
  await modal().findByText("通过 1 个");
  vi.mocked(invoke).mockResolvedValueOnce({ ...receipt(), details: { status: "stateChanged" } });
  click("重新核对");
  expect(await modal().findByText(/核对期间容器状态发生变化/)).toBeTruthy();
  expect(modal().getByText("运行中 2 · 已退出 1")).toBeTruthy();
  expect(modal().queryByText(/通过 1 个|非零 1 个|无法完整核对/)).toBeNull();
  expect(modal().queryByRole("alert")).toBeNull();
  vi.mocked(invoke).mockResolvedValueOnce({
    ...receipt(),
    states: { exited: 3 },
    details: { ...sampledDetails, exits: { nonzero: 3 } },
  });
  click("重新核对");
  expect(await modal().findByText("非零 3 个")).toBeTruthy();
  expect(modal().queryByText(/变化前|运行中/)).toBeNull();
  expect(probes()).toHaveLength(3);
});

it("拒绝与运行或退出总数不符、超限、缺项、未知详情或夹带私有内容的回执", async () => {
  const { details } = receipt();
  for (const change of [
    { details: null },
    { details: undefined },
    { details: { status: "unknown" } },
    { details: { ...details, health: [] } },
    { details: { ...details, health: { healthy: 1 } } },
    { details: { ...details, health: { healthy: 1.5, starting: 0.5 } } },
    { details: { ...details, health: { healthy: 3, starting: -1 } } },
    { details: { ...details, health: { healthy: 2, unhealthy: 0 } } },
    { details: { ...details, health: { unknown: 2 } } },
    { details: { ...details, exits: { zero: 1, nonzero: 1 } } },
    { details: { ...details, exits: { other: 1 } } },
    { details: { ...details, log: "PRIVATE" } },
    { details: { ...details, status: "unavailable" } },
    { details: { ...details, status: "stateChanged" } },
    { states: { paused: 1 }, details: { status: "stateChanged" } },
    { states: { exited: 65 }, details: { status: "stateChanged" } },
    { details: { status: "tooMany", limit: 64 } },
    { states: {}, details: { status: "unavailable" } },
    { states: { running: 65 }, details: { status: "tooMany", limit: 63 } },
    { states: { running: 65 }, details: { ...sampledDetails, health: { healthy: 65 } } },
    { states: { paused: 2, exited: 1 } },
  ]) {
    vi.mocked(invoke).mockResolvedValueOnce({ ...receipt(), ...change });
    await expect(checkProjectServices(path, "compose.yaml")).rejects.toThrow(/不完整或已过期/);
  }
});

it("拒绝过期、跨目录、跨文件、越界、未知状态和夹带标签或计划的响应", async () => {
  for (const change of [
    { projectDirectory: other },
    { configFile: "nested/compose.yml" },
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
