import { invoke } from "@tauri-apps/api/core";
import { allModules, Modules } from "../lib/modules";
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { historyList, type HistoryEntry } from "../api";
import SettingsView, { HistoryView } from "./SettingsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../api", () => ({
  historyList: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(() => Promise.resolve("0.7.1")) }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
vi.mock("@tauri-apps/plugin-autostart", () => ({
  isEnabled: vi.fn(() => Promise.resolve(false)),
  enable: vi.fn(() => Promise.resolve()),
  disable: vi.fn(() => Promise.resolve()),
}));

const history: HistoryEntry[] = [
  { time: 1730000000000, kind: "install", detail: "安装 node@22.3.0" },
  { time: 1730000100000, kind: "unknown-kind", detail: "未知动作" },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(historyList).mockResolvedValue(history);
});

afterEach(cleanup);

describe("SettingsView", () => {
  it("在关于中显示项目许可", () => {
    render(<SettingsView onEaster={vi.fn()} />);
    fireEvent.click(screen.getByText("关于 Z.Env"));
    expect(screen.getByText("MIT 许可")).toBeTruthy();
  });

  it("显示应用版本与操作历史（kind 映射为中文）", async () => {
    render(<SettingsView onEaster={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("0.7.1")).toBeTruthy());
    expect(historyList).not.toHaveBeenCalled();
    render(<HistoryView />);
    expect(await screen.findByText("安装")).toBeTruthy();
    expect(screen.getByText("安装 node@22.3.0")).toBeTruthy();
    // 未知 kind 原样显示，不猜测
    expect(screen.getByText("unknown-kind")).toBeTruthy();
  });

  it("历史为空时给出空态说明", async () => {
    vi.mocked(historyList).mockResolvedValue([]);
    render(<HistoryView />);
    expect(await screen.findByText(/还没有管理动作记录/)).toBeTruthy();
  });

  it("连点版本号 6 次触发彩蛋", async () => {
    const onEaster = vi.fn();
    render(<SettingsView onEaster={onEaster} />);
    const version = await screen.findByText("0.7.1");

    for (let i = 0; i < 5; i += 1) fireEvent.click(version);
    expect(onEaster).not.toHaveBeenCalled();
    fireEvent.click(version);
    expect(onEaster).toHaveBeenCalledTimes(1);
  });

  it("开机自启状态来自后端并可切换", async () => {
    const autostart = await import("@tauri-apps/plugin-autostart");
    render(<SettingsView onEaster={vi.fn()} />);
    expect(await screen.findByText("已关闭")).toBeTruthy();

    fireEvent.click(screen.getByRole("switch", { name: "开机自启" }));
    await waitFor(() => expect(autostart.enable).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("已开启")).toBeTruthy();
  });
});

it("开机自启读取失败时允许重试，不显示已关闭或开放错误切换", async () => {
  const autostart = await import("@tauri-apps/plugin-autostart");
  vi.mocked(autostart.isEnabled)
    .mockRejectedValueOnce(new Error("权限不足"))
    .mockResolvedValueOnce(true);
  render(<SettingsView onEaster={vi.fn()} />);
  expect(await screen.findByText(/无法读取开机自启设置/)).toBeTruthy();
  expect(screen.queryByText("已关闭")).toBeNull();
  expect(screen.queryByRole("switch")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  expect(await screen.findByText("已开启")).toBeTruthy();
});

it("历史翻页和搜索覆盖整份结果，刷新失败保留已有历史", async () => {
  vi.mocked(historyList).mockResolvedValue(
    Array.from({ length: 60 }, (_, i) => ({
      time: 1730000000 - i,
      kind: "install",
      detail: `node@${i}`,
    })),
  );
  render(<HistoryView />);
  expect(await screen.findByText("node@0")).toBeTruthy();
  expect(screen.queryByText("node@8")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "显示更多" }));
  expect(screen.getByText("node@8")).toBeTruthy();
  fireEvent.change(screen.getByRole("searchbox", { name: "搜索历史" }), {
    target: { value: "NODE@59" },
  });
  expect(screen.getByText("node@59")).toBeTruthy();
  expect(screen.queryByText("node@8")).toBeNull();
  vi.mocked(historyList).mockRejectedValueOnce(new Error("读取超时"));
  fireEvent.click(screen.getByRole("button", { name: "刷新" }));
  expect(await screen.findByText(/读取超时/)).toBeTruthy();
  expect(screen.getByText("node@59")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "重试" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("发现版本后退出检查状态，点击安装前不下载，重启失败不重复安装", async () => {
  const { check } = await import("@tauri-apps/plugin-updater");
  const { relaunch } = await import("@tauri-apps/plugin-process");
  const downloadAndInstall = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn().mockResolvedValue(undefined);
  vi.mocked(check).mockResolvedValueOnce({
    version: "3.0.0",
    downloadAndInstall,
    close,
  } as unknown as import("@tauri-apps/plugin-updater").Update);
  vi.mocked(relaunch).mockRejectedValueOnce(new Error("无法重启"));
  render(<SettingsView onEaster={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  expect(await screen.findByText(/发现新版本 3.0.0/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "检查更新" })).toHaveProperty("disabled", false);
  expect(downloadAndInstall).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "下载并安装" }));
  expect(await screen.findByText(/请手动重启/)).toBeTruthy();
  expect(downloadAndInstall).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "下载并安装" })).toBeNull();
});

it("reviews only three closed updater fields from the explicit macOS picker", async () => {
  let respond: ((value: unknown) => void) | undefined;
  vi.mocked(invoke).mockImplementation(async (_name, args) =>
    (args as { intent: { kind: string } }).intent.kind === "cancel"
      ? null
      : new Promise((resolve) => {
          respond = resolve;
        }),
  );
  const page = (platform: string) => (
    <Modules.Provider
      value={{
        enabled: allModules,
        catalog: {
          schemaVersion: 1,
          firstRun: false,
          revision: 1,
          enabled: allModules,
          modules: [],
          platform,
        },
      }}
    >
      <SettingsView onEaster={vi.fn()} />
    </Modules.Provider>
  );
  const view = render(page("linux"));
  expect(screen.queryByRole("button", { name: "选择本地更新清单" })).toBeNull();
  view.rerender(page("macos"));
  const pick = () => fireEvent.click(screen.getByRole("button", { name: "选择本地更新清单" }));
  expect(invoke).not.toHaveBeenCalled();
  pick();
  const retired = respond;
  view.rerender(page("linux"));
  await act(async () =>
    retired?.({ kind: "targets", macos: "present", windows: "missing", linux: "incomplete" }),
  );
  view.rerender(page("macos"));
  expect(screen.queryByText(/darwin-aarch64：/)).toBeNull();
  pick();
  await act(async () =>
    respond?.({ kind: "targets", macos: "present", windows: "missing", linux: "incomplete" }),
  );
  expect(screen.getByText("darwin-aarch64：必要字段形式齐全")).toBeTruthy();
  expect(screen.getByText("windows-x86_64：缺少条目")).toBeTruthy();
  expect(screen.getByText("linux-x86_64：字段缺失或格式不符")).toBeTruthy();
  expect(screen.getByText(/未验证签名、下载或安装/)).toBeTruthy();
  expect(vi.mocked(invoke).mock.calls.map(([name]) => name)).toEqual(
    Array(3).fill("updater_manifest_review"),
  );
});
