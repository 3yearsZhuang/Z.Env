// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  onInstallProgress,
  snapshotExport,
  snapshotPreview,
  snapshotRestore,
  type SnapshotPlan,
} from "../api";
import { invoke } from "@tauri-apps/api/core";
import SnapshotPanel from "./SnapshotPanel";
import { allModules, Modules } from "../lib/modules";
import { confirmWrite } from "../lib/confirm";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

vi.mock("../lib/confirm", () => ({ confirmWrite: vi.fn() }));

vi.mock("../api", () => ({
  snapshotExport: vi.fn(),
  snapshotRestore: vi.fn(),
  snapshotPreview: vi.fn(),
  onInstallProgress: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: vi.fn(),
  open: vi.fn(),
}));

const plan: SnapshotPlan = {
  source: "/tmp/snap.toml",
  original: null,
  tools: { node: ["22.23.2"] },
  envKeys: ["HTTP_PROXY"],
  brewPackages: 2,
  runtimes: {
    engines: ["OrbStack"],
    machines: [
      {
        engine: "OrbStack",
        name: "ubuntu",
        distro: "ubuntu",
        osRelease: "Ubuntu 24.04 LTS",
        arch: "arm64",
        cpus: 4,
        memoryMib: 4096,
      },
    ],
    currentContext: "orbstack",
  },
  warnings: ["brew 软件需要手动执行 brew bundle"],
};

beforeEach(async () => {
  vi.resetAllMocks();
  vi.mocked(onInstallProgress).mockResolvedValue(() => {});
  vi.mocked(snapshotExport).mockResolvedValue({
    tools: 3,
    envVars: 1,
    brewPackages: 2,
    runtimeMachines: 0,
    path: "/tmp/zenv-snapshot.toml",
  });
  vi.mocked(snapshotPreview).mockResolvedValue(plan);
  vi.mocked(snapshotRestore).mockResolvedValue("重建完成，已激活 3 个版本");
});

afterEach(cleanup);

describe("SnapshotPanel", () => {
  it("导出时把「包含全局环境变量」传给后端并显示汇总", async () => {
    const { save } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(save).mockResolvedValue("/tmp/zenv-snapshot.toml");

    render(<SnapshotPanel />);
    fireEvent.click(screen.getByLabelText(/导出包含全局环境变量/));
    fireEvent.click(screen.getByRole("button", { name: "导出快照" }));

    await waitFor(() =>
      expect(snapshotExport).toHaveBeenCalledWith("/tmp/zenv-snapshot.toml", true),
    );
    expect(await screen.findByText(/mise 工具 3 个 · 全局 env 1 个 · brew 软件 2 个/)).toBeTruthy();
  });

  it("停用容器时导出明确显示未采集，而非零台机器；重新启用后显示实际数量", async () => {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = "/tmp/zenv-snapshot.toml";
    vi.mocked(save).mockResolvedValue(path);
    const summary = { path, tools: 1, envVars: 0, brewPackages: 2 };
    vi.mocked(snapshotExport)
      .mockResolvedValueOnce({ ...summary, containersSkipped: true, runtimeMachines: 0 })
      .mockResolvedValueOnce({ ...summary, containersSkipped: false, runtimeMachines: 1 });
    const panel = (containers: boolean) => (
      <Modules.Provider value={{ enabled: { ...allModules, containers } }}>
        <SnapshotPanel />
      </Modules.Provider>
    );
    const { rerender } = render(panel(false));
    expect(screen.getByText(/导出时跳过容器信息/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "导出快照" }));
    expect(await screen.findByText(/未采集容器信息/)).toBeTruthy();
    expect(screen.queryByText(/Linux 机器/)).toBeNull();
    expect(snapshotExport).toHaveBeenCalledWith(path, false);
    rerender(panel(true));
    expect(screen.queryByText(/导出时跳过容器信息/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "导出快照" }));
    expect(await screen.findByText(/Linux 机器 1 台（仅记录）/)).toBeTruthy();
    expect(screen.queryByText(/未采集容器信息/)).toBeNull();
  });

  it("恢复停用容器时导出的快照，确认框保留未采集提示，不臆造机器", async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/tmp/snap.toml");
    vi.mocked(snapshotPreview).mockResolvedValueOnce({
      ...plan,
      runtimes: { skipped: true },
      warnings: ["导出时容器管理已停用，未采集引擎、机器和上下文。"],
    });
    vi.mocked(confirmWrite).mockResolvedValue(false);
    render(<SnapshotPanel />);
    fireEvent.click(screen.getByRole("button", { name: "从快照重建" }));
    await waitFor(() => expect(confirmWrite).toHaveBeenCalledOnce());
    const message = vi.mocked(confirmWrite).mock.calls[0][0];
    expect(message).toContain("未采集引擎、机器和上下文");
    expect(message).not.toContain("容器运行时（仅记录，不会恢复）");
    expect(snapshotRestore).not.toHaveBeenCalled();
  });

  it("导出取消时不调用后端", async () => {
    const { save } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(save).mockResolvedValue(null);

    render(<SnapshotPanel />);
    fireEvent.click(screen.getByRole("button", { name: "导出快照" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(snapshotExport).not.toHaveBeenCalled();
  });

  it("重建先预览再执行，期间上报通道占用并推送日志", async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/tmp/snap.toml");
    vi.mocked(confirmWrite).mockResolvedValue(true);
    const onRestored = vi.fn();
    const onRestoreBusyChange = vi.fn();

    render(<SnapshotPanel onRestored={onRestored} onRestoreBusyChange={onRestoreBusyChange} />);
    fireEvent.click(screen.getByRole("button", { name: "从快照重建" }));

    await waitFor(() => expect(snapshotRestore).toHaveBeenCalledTimes(1));
    // 预览摘要进入确认框：工具、env、brew 与警告都要出现在文案里
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).toContain("node: 22.23.2");
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).toContain("HTTP_PROXY");
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).toContain("brew 软件需要手动执行 brew bundle");
    // 容器层必须在确认框里明确标注"不会恢复"，避免误以为机器和镜像一起搬了。
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).toContain("容器运行时（仅记录，不会恢复）");
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).toContain("OrbStack/ubuntu");

    expect(onRestoreBusyChange.mock.calls).toEqual([[true], [false]]);
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("重建完成，已激活 3 个版本")).toBeTruthy();
  });

  it("预览失败时只提示原因，不进入重建", async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/tmp/broken.toml");
    vi.mocked(snapshotPreview).mockRejectedValueOnce(new Error("不是快照文件"));
    vi.mocked(confirmWrite).mockResolvedValue(true);

    render(<SnapshotPanel />);
    fireEvent.click(screen.getByRole("button", { name: "从快照重建" }));

    expect(await screen.findByText("预览失败：不是快照文件")).toBeTruthy();
    expect(confirmWrite).not.toHaveBeenCalled();
    expect(snapshotRestore).not.toHaveBeenCalled();
  });

  it("用户在确认框取消时不重建", async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/tmp/snap.toml");
    vi.mocked(confirmWrite).mockResolvedValue(false);

    render(<SnapshotPanel />);
    fireEvent.click(screen.getByRole("button", { name: "从快照重建" }));
    await waitFor(() => expect(confirmWrite).toHaveBeenCalled());
    expect(snapshotRestore).not.toHaveBeenCalled();
  });

  it("旧快照没有容器层时确认框不出现容器行", async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/tmp/old.toml");
    vi.mocked(snapshotPreview).mockResolvedValueOnce({ ...plan, runtimes: {} });
    vi.mocked(confirmWrite).mockResolvedValue(false);

    render(<SnapshotPanel />);
    fireEvent.click(screen.getByRole("button", { name: "从快照重建" }));
    await waitFor(() => expect(confirmWrite).toHaveBeenCalled());
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).not.toContain("容器运行时");
  });

  it("另一路安装进行中时禁用重建并说明原因", () => {
    render(<SnapshotPanel machineInstallBusy />);
    expect(screen.getByRole("button", { name: "从快照重建" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/「环境预设安装」进行中/)).toBeTruthy();
  });
});

it("previews selected snapshot pins without invoking restore or retaining a retired visit", async () => {
  let resolve: ((value: unknown) => void) | undefined;
  let reject: (() => void) | undefined;
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    const { intent } = args as { intent: { kind: string; id: string } };
    expect(Object.keys(intent).sort()).toEqual(["id", "kind"]);
    if (intent.kind === "cancel") return null;
    return new Promise((done, fail) => {
      resolve = done;
      reject = () => fail(new Error("fixture transport failure"));
    });
  });
  const page = (active: boolean, development = true) => (
    <Modules.Provider
      value={{
        enabled: { ...allModules, development },
        catalog: {
          schemaVersion: 1,
          platform: "macos",
          revision: 1,
          firstRun: false,
          enabled: { ...allModules, development },
          modules: [],
        },
      }}
    >
      <SnapshotPanel versionPreviewActive={active} />
    </Modules.Provider>
  );
  const panel = render(page(true, false));
  expect(screen.queryByRole("button", { name: "选择备份并核对版本声明" })).toBeNull();
  panel.rerender(page(true));
  const click = () =>
    fireEvent.click(screen.getByRole("button", { name: "选择备份并核对版本声明" }));
  const result = {
    kind: "preview",
    node: { kind: "exact", version: "22.1.0" },
    python: { kind: "absent" },
  };
  expect(invoke).not.toHaveBeenCalled();
  click();
  const late = resolve;
  panel.rerender(page(false));
  panel.rerender(page(true));
  await act(async () => late?.(result));
  expect(screen.queryByText(/Node.js：22.1.0/)).toBeNull();
  click();
  await act(async () => resolve?.(result));
  expect(screen.getByText("Node.js：22.1.0；Python：未声明")).toBeTruthy();
  const selectTarget = () =>
    fireEvent.click(screen.getByRole("button", { name: "选择目标设备导出的备份" }));
  selectTarget();
  await act(async () => resolve?.({ ...result, python: { kind: "exact", version: "3.13.1" } }));
  expect(screen.getByText(/Node.js：声明相同/)).toBeTruthy();
  expect(screen.getByText(/Python：仅目标备份声明/)).toBeTruthy();
  selectTarget();
  await act(async () => resolve?.(null));
  expect(screen.getByText(/Python：仅目标备份声明/)).toBeTruthy();
  click();
  await act(async () => resolve?.(result));
  expect(screen.queryByLabelText("备份版本声明对照")).toBeNull();
  selectTarget();
  await act(async () => resolve?.(result));
  selectTarget();
  await act(async () => reject?.());
  expect(screen.queryByLabelText("备份版本声明对照")).toBeNull();
  expect(screen.getByText("Node.js：22.1.0；Python：未声明")).toBeTruthy();
  selectTarget();
  await act(async () => resolve?.(result));
  click();
  await act(async () => reject?.());
  expect(screen.queryByLabelText("备份版本声明对照")).toBeNull();
  expect(screen.queryByText("Node.js：22.1.0；Python：未声明")).toBeNull();
  expect(vi.mocked(invoke).mock.calls.map(([command]) => command)).toEqual(
    Array(10).fill("snapshot_selected_versions"),
  );
  expect(snapshotPreview).not.toHaveBeenCalled();
  expect(snapshotRestore).not.toHaveBeenCalled();
});
