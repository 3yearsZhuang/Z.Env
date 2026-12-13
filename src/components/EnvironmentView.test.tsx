// @vitest-environment jsdom
import { useEffect, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectToolSources,
  doctorFix,
  doctorRun,
  envCenterList,
  envCenterConflictCount,
  getEnvInfo,
  listTools,
  managedReconcile,
} from "../api";
import EnvironmentView from "./EnvironmentView";
import { Navigation } from "./Navigation";
import { isToolPane, pageOf, type ToolPane } from "../lib/nav";
import type {
  InventoryInstallRequest,
  InventoryInstallTarget,
  InventoryTool,
} from "../lib/inventoryNavigation";

vi.mock("../api", () => ({
  detectSystemVersions: vi.fn(async () => []),
  detectToolSources: vi.fn(),
  doctorFix: vi.fn(),
  doctorRun: vi.fn(),
  envCenterList: vi.fn(),
  envCenterConflictCount: vi.fn(),
  getEnvInfo: vi.fn(),
  listTools: vi.fn(),
  managedAdopt: vi.fn(),
  managedReconcile: vi.fn(),
  uninstallSystemPackage: vi.fn(),
  uninstallVersion: vi.fn(),
  useVersion: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));
vi.mock("../lib/useMachineInstall", () => ({
  useMachineInstall: () => ({ installBusy: false }),
}));
const probe = vi.hoisted(() => ({
  nodeInstallations: 0,
  snapshot: vi.fn<({ onRestored }: { onRestored: () => void }) => void>(),
  nodeHandled: undefined as ((id: number) => void) | undefined,
  dialogClaim: undefined as ((toolId: InventoryTool) => number | null) | undefined,
  dialogRelease: undefined as ((toolId: InventoryTool, token: number) => void) | undefined,
}));
vi.mock("./NodeInventoryPanel", () => ({
  default: ({
    active,
    focusRequest,
    refreshRequest,
    onReadState,
    installRequest,
    onInstallRequestHandled,
    planDialogOwner,
    claimPlanDialog,
    releasePlanDialog,
  }: {
    active: boolean;
    focusRequest: number;
    refreshRequest: number;
    onReadState?: (state: unknown) => void;
    installRequest?: InventoryInstallRequest;
    onInstallRequestHandled?: (id: number) => void;
    planDialogOwner?: InventoryTool | null;
    claimPlanDialog?: (toolId: InventoryTool) => number | null;
    releasePlanDialog?: (toolId: InventoryTool, token: number) => void;
  }) => {
    probe.nodeHandled = onInstallRequestHandled;
    probe.dialogClaim = claimPlanDialog;
    probe.dialogRelease = releasePlanDialog;
    useEffect(() => {
      onReadState?.({
        snapshot: { installations: Array.from({ length: probe.nodeInstallations }, () => ({})) },
        loading: false,
        error: null,
      });
    }, [onReadState]);
    return (
      <section
        aria-label="Node 只读清单"
        data-active={String(active)}
        data-focus={focusRequest}
        data-refresh={refreshRequest}
        data-plan={
          installRequest
            ? `${installRequest.requestId}:${installRequest.providerId}:${installRequest.packageId}`
            : ""
        }
        data-opener={installRequest?.opener?.textContent ?? ""}
        data-dialog-owner={planDialogOwner ?? ""}
      >
        外部 Node 实例
      </section>
    );
  },
}));
vi.mock("./PythonInventoryPanel", () => ({
  default: ({
    active,
    installRequest,
  }: {
    active: boolean;
    installRequest?: InventoryInstallRequest;
  }) => (
    <section
      aria-label="Python 只读清单"
      data-active={String(active)}
      data-plan={
        installRequest
          ? `${installRequest.requestId}:${installRequest.providerId}:${installRequest.packageId}`
          : ""
      }
    >
      Python 来源记录
      <input aria-label="Python 清单会话" defaultValue="已有会话" />
    </section>
  ),
}));
vi.mock("./SoftwareView", () => ({
  default: ({
    active,
    onShowInventory,
    onPreviewInstall,
  }: {
    active: boolean;
    onShowInventory: (tool: InventoryTool) => void;
    onPreviewInstall: (target: InventoryInstallTarget, opener?: HTMLElement) => void;
  }) => (
    <section aria-label="兼容软件列表" data-active={String(active)}>
      <input aria-label="兼容渠道会话" defaultValue="旧会话" />
      <button onClick={() => onShowInventory("python")}>查看 Python 实例</button>
      <button
        onClick={(event) =>
          onPreviewInstall(
            { toolId: "node", providerId: "brew", packageId: "node@22" },
            event.currentTarget,
          )
        }
      >
        预览 Node brew
      </button>
      <button
        onClick={(event) =>
          onPreviewInstall(
            { toolId: "python", providerId: "brew", packageId: "python@3.13" },
            event.currentTarget,
          )
        }
      >
        预览 Python brew
      </button>
    </section>
  ),
}));
vi.mock("./InstallDialog", () => ({ default: () => null }));
vi.mock("./EnvPanel", () => ({ default: () => <div>环境变量内容</div> }));
vi.mock("./MachinePresetSection", () => ({ default: () => null }));
vi.mock("./SnapshotPanel", () => ({
  default: (props: { onRestored: () => void }) => {
    probe.snapshot(props);
    return <button onClick={props.onRestored}>模拟重建完成</button>;
  },
}));

beforeEach(() => {
  vi.resetAllMocks();
  probe.nodeInstallations = 0;
  probe.nodeHandled = undefined;
  probe.dialogClaim = undefined;
  probe.dialogRelease = undefined;
  vi.mocked(listTools).mockResolvedValue([]);
  vi.mocked(detectToolSources).mockResolvedValue([]);
  vi.mocked(getEnvInfo).mockResolvedValue({
    mise_version: null,
    git_version: null,
    os: { name: "macOS", version: "test", arch: "arm64" },
    pkg: [],
  });
  vi.mocked(envCenterConflictCount).mockResolvedValue(0);
  vi.mocked(envCenterList).mockResolvedValue({
    revision: "test",
    configPath: "/fixture/config.toml",
    exists: false,
    entries: [],
    conflicts: [],
    systemEnv: [],
  });
  vi.mocked(doctorRun).mockResolvedValue([
    {
      id: "managed-health",
      title: "托管接入",
      level: "warn",
      detail: "待显式处理",
      hint: "",
      fixable: true,
    },
  ]);
  vi.mocked(doctorFix).mockResolvedValue("已修复");
});
afterEach(cleanup);

function ToolWorkspace({
  active = true,
  initial = "runtime",
}: {
  active?: boolean;
  initial?: ToolPane;
}) {
  const [request, setRequest] = useState({ pane: initial, id: 1 });
  const [count, setCount] = useState(0);
  const navigate = (target: Parameters<typeof isToolPane>[0]) => {
    if (isToolPane(target)) setRequest((prev) => ({ id: prev.id + 1, pane: target }));
  };
  return (
    <>
      <Navigation
        current={pageOf(request.pane)}
        conflictCount={count}
        collapsed={false}
        theme="auto"
        navigate={navigate}
        toggle={vi.fn()}
        openSearch={vi.fn()}
        setTheme={vi.fn()}
      />
      <EnvironmentView
        toolRequest={request}
        active={active}
        onNavigate={navigate}
        onConflictCount={setCount}
      />
    </>
  );
}
const go = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("本机环境的读取边界", () => {
  it("快捷跳转返回原清单时保留输入", async () => {
    const request = { pane: "python", id: 1 } as const;
    const page = render(<EnvironmentView toolRequest={request} />);
    const python = await screen.findByRole("region", { name: "Python 只读清单" });
    expect(python.getAttribute("data-active")).toBe("true");
    const input = screen.getByLabelText("Python 清单会话");
    fireEvent.change(input, { target: { value: "保留草稿" } });
    page.rerender(<EnvironmentView active={false} toolRequest={request} />);
    page.rerender(<EnvironmentView active toolRequest={{ pane: "env", id: 2 }} />);
    expect(screen.getByRole("heading", { name: "环境变量" })).toBeTruthy();
    page.rerender(<EnvironmentView toolRequest={{ ...request, id: 3 }} />);
    expect(python.getAttribute("data-active")).toBe("true");
    expect(input).toHaveProperty("value", "保留草稿");
    expect(listTools).not.toHaveBeenCalled();
  });
  it("运行时只读取冲突计数，打开环境变量才读取实际值", async () => {
    render(<ToolWorkspace />);
    expect(screen.getByRole("region", { name: "Node 只读清单" }).getAttribute("data-active")).toBe(
      "true",
    );
    await waitFor(() => expect(envCenterConflictCount).toHaveBeenCalledTimes(1));
    expect(envCenterList).not.toHaveBeenCalled();
    go("环境变量");
    await waitFor(() => expect(envCenterList).toHaveBeenCalledTimes(1));
    expect(listTools).not.toHaveBeenCalled();
    expect(detectToolSources).not.toHaveBeenCalled();
    expect(doctorRun).not.toHaveBeenCalled();
    expect(managedReconcile).not.toHaveBeenCalled();
    expect(doctorFix).not.toHaveBeenCalled();
  });

  it("版本管理读取失败不影响体检，明确修复后刷新版本清单", async () => {
    const user = userEvent.setup();
    vi.mocked(listTools).mockRejectedValue(new Error("mise 不可用"));
    vi.mocked(detectToolSources).mockResolvedValue([
      { tool: "python", version: "3.12.1", manager: "pyenv", path: "/fixture/pyenv/3.12.1" },
    ]);
    render(<ToolWorkspace />);
    await user.click(screen.getByText("切换与接管"));
    expect(await screen.findByText("python")).toBeTruthy();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(managedReconcile).not.toHaveBeenCalled();
    expect(doctorFix).not.toHaveBeenCalled();
    go("环境体检");
    await user.click(await screen.findByRole("button", { name: "一键修复" }));
    await waitFor(() => expect(doctorFix).toHaveBeenCalledExactlyOnceWith("managed-health"));
    go("运行时版本");
    await user.click(screen.getByRole("button", { name: /Node\.js/ }));
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Node 只读清单" }).getAttribute("data-refresh"),
      ).toBe("1"),
    );
    expect(managedReconcile).not.toHaveBeenCalled();
  });

  it("新 Node 定位可从变量页切回运行时，失活不重复消费旧意图", async () => {
    const view = render(<EnvironmentView toolRequest={{ pane: "env", id: 1 }} />);
    expect(
      screen
        .getByRole("region", { name: "Node 只读清单", hidden: true })
        .getAttribute("data-active"),
    ).toBe("false");
    const target = { pane: "node", id: 2 } as const;
    view.rerender(<EnvironmentView toolRequest={target} />);
    expect(screen.getByRole("heading", { name: "运行时版本" })).toBeTruthy();
    go(/Python/);
    await screen.findByRole("region", { name: "Python 只读清单" });
    view.rerender(<EnvironmentView active={false} toolRequest={target} />);
    view.rerender(<EnvironmentView active toolRequest={target} />);
    expect(screen.getByRole("region", { name: "Python 只读清单" })).toBeTruthy();
  });

  it("重建期间切到环境变量，完成后按当前页面重新读取详情", async () => {
    render(<ToolWorkspace initial="snapshot" />);
    const [job] = probe.snapshot.mock.lastCall!;
    expect(envCenterList).not.toHaveBeenCalled();
    go("环境变量");
    await waitFor(() => expect(envCenterList).toHaveBeenCalledTimes(1));
    await act(async () => job.onRestored());
    expect(envCenterList).toHaveBeenCalledTimes(2);
    expect(envCenterConflictCount).toHaveBeenCalledTimes(1);
  });

  it("预设和快照分开显示，重建完成通知 Node 重新读取", async () => {
    const user = userEvent.setup();
    render(<ToolWorkspace initial="preset" />);
    expect(screen.queryByRole("button", { name: "模拟重建完成" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "整机快照" }));
    await user.click(screen.getByRole("button", { name: "模拟重建完成" }));
    go("运行时版本");
    expect(screen.getByRole("region", { name: "Node 只读清单" }).getAttribute("data-refresh")).toBe(
      "1",
    );
  });

  it("其他页面完成安装时也通知当前 Node 清单", () => {
    const { rerender } = render(<EnvironmentView inventoryChange={0} />);
    rerender(<EnvironmentView inventoryChange={1} />);
    expect(screen.getByRole("region", { name: "Node 只读清单" }).getAttribute("data-refresh")).toBe(
      "1",
    );
  });
  it("软件安装首次打开才加载，切换功能保留筛选", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ToolWorkspace />);
    expect(screen.queryByRole("region", { name: "兼容软件列表" })).toBeNull();
    go("软件安装");
    const session = await screen.findByRole("textbox", { name: "兼容渠道会话" });
    await user.clear(session);
    await user.type(session, "正在核对的内容");
    go("运行时版本");
    expect(
      screen
        .getByRole("region", { name: "兼容软件列表", hidden: true })
        .getAttribute("data-active"),
    ).toBe("false");
    rerender(<ToolWorkspace active={false} />);
    rerender(<ToolWorkspace />);
    go("软件安装");
    expect(screen.getByRole("textbox", { name: "兼容渠道会话" })).toHaveProperty(
      "value",
      "正在核对的内容",
    );
  });
  it("软件安装直达目录，不启动切换与接管的扫描", async () => {
    render(<ToolWorkspace initial="software" />);
    await screen.findByRole("region", { name: "兼容软件列表" });
    expect(listTools).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Node 只读清单" })).toBeNull();
    go("环境变量");
    expect(screen.queryByRole("region", { name: "兼容软件列表" })).toBeNull();
    expect(screen.getByRole("heading", { name: "环境变量" })).toBeTruthy();
  });
  it("Python 清单首次显式打开才挂载，切回 Node 保留两个独立读取会话", async () => {
    const user = userEvent.setup();
    render(<EnvironmentView />);
    expect(screen.queryByRole("region", { name: "Python 只读清单" })).toBeNull();
    // 新的运行时切换器是第一入口，不需要先展开能力台账
    await user.click(screen.getByRole("button", { name: /Python/ }));
    const python = await screen.findByRole("region", { name: "Python 只读清单" });
    expect(python.getAttribute("data-active")).toBe("true");
    expect(
      screen
        .getByRole("region", { name: "Node 只读清单", hidden: true })
        .getAttribute("data-active"),
    ).toBe("false");
    await user.click(screen.getByRole("button", { name: /Node.js/ }));
    expect(python.getAttribute("data-active")).toBe("false");
    expect(screen.getByRole("region", { name: "Node 只读清单" }).getAttribute("data-active")).toBe(
      "true",
    );
  });
});

describe("本机工具页的简明性", () => {
  it("切换卡只说清状态：未读取、实例数量、读取失败三种文案", async () => {
    const user = userEvent.setup();
    probe.nodeInstallations = 3;
    render(<ToolWorkspace />);

    const nodeCard = screen.getByRole("button", { name: /Node\.js/ });
    expect(nodeCard.textContent).toContain("3 个安装实例");
    // Python 未展开过，不谎报数量
    expect(screen.getByRole("button", { name: /Python/ }).textContent).toContain("点击查看实例");

    // 切换卡不再罗列来源清单（来源细节留给下方清单面板）
    expect(nodeCard.textContent).not.toContain("mise / nvm / Homebrew");
    await user.click(screen.getByRole("button", { name: "环境变量" }));
    go("运行时版本");
    expect(screen.getByRole("button", { name: /Node\.js/ }).textContent).toContain("3 个安装实例");
  });

  it("环境体检独立打开才巡检", async () => {
    const user = userEvent.setup();
    render(<ToolWorkspace />);
    expect(doctorRun).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "环境体检" }));
    await waitFor(() => expect(doctorRun).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("托管接入 · 注意")).toBeTruthy();
  });

  it("版本管理与软件安装各自只显示相关内容", async () => {
    render(<ToolWorkspace />);
    go(/切换与接管/);
    expect(await screen.findByText("已安装的运行时")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "兼容软件列表" })).toBeNull();
    go("软件安装");
    expect(await screen.findByRole("region", { name: "兼容软件列表" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "版本管理" })).toBeNull();
  });
  it("变量冲突计数随侧栏入口显示，不自动读取详情", async () => {
    vi.mocked(envCenterConflictCount).mockResolvedValue(2);
    render(<ToolWorkspace />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "环境变量" }).textContent).toContain("2"),
    );
    expect(envCenterList).not.toHaveBeenCalled();
    expect(screen.queryByText(/个环境变量同名冲突/)).toBeNull();
  });
});

describe("卡片导航与单份安装意图", () => {
  it("鼠标点击未改变焦点时也保存实际计划按钮", async () => {
    const user = userEvent.setup();
    render(<ToolWorkspace />);
    await user.click(screen.getByRole("button", { name: "软件安装" }));
    const opener = await screen.findByRole("button", { name: "预览 Node brew" });
    const input = screen.getByRole("textbox", { name: "兼容渠道会话" });
    input.focus();
    fireEvent.click(opener);
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole("region", { name: "Node 只读清单" }).getAttribute("data-opener")).toBe(
      "预览 Node brew",
    );
  });
  it("旧列表失败仍可进入 Python 实例，切回后保留已经访问的清单会话", async () => {
    const user = userEvent.setup();
    vi.mocked(listTools).mockRejectedValue("旧 mise 读取失败");
    render(<ToolWorkspace />);
    await user.click(screen.getByRole("button", { name: "软件安装" }));
    await user.click(await screen.findByRole("button", { name: "查看 Python 实例" }));
    const python = await screen.findByRole("region", { name: "Python 只读清单" });
    expect(python.getAttribute("data-active")).toBe("true");
    const session = screen.getByRole("textbox", { name: "Python 清单会话" });
    await user.clear(session);
    await user.type(session, "待核对实例");
    await user.click(screen.getByRole("button", { name: /Node\.js/ }));
    expect(python.getAttribute("data-active")).toBe("false");
    go("软件安装");
    await user.click(screen.getByRole("button", { name: "查看 Python 实例" }));
    expect(screen.getByRole("region", { name: "Python 只读清单" })).toBe(python);
    expect((session as HTMLInputElement).value).toBe("待核对实例");
  });

  it("跨工具计划保留原生包身份，迟到的旧请求不能清空新请求", async () => {
    const user = userEvent.setup();
    render(<ToolWorkspace />);
    await user.click(screen.getByRole("button", { name: "软件安装" }));
    const opener = await screen.findByRole("button", { name: "预览 Node brew" });
    opener.focus();
    await user.keyboard("{Enter}");
    const node = screen.getByRole("region", { name: "Node 只读清单" });
    expect(node.getAttribute("data-plan")).toBe("1:brew:node@22");
    expect(node.getAttribute("data-opener")).toBe("预览 Node brew");
    const oldHandled = probe.nodeHandled!;
    go("软件安装");
    await user.click(screen.getByRole("button", { name: "预览 Python brew" }));
    const python = await screen.findByRole("region", { name: "Python 只读清单" });
    expect(python.getAttribute("data-plan")).toBe("2:brew:python@3.13");
    expect(node.getAttribute("data-plan")).toBe("");
    act(() => oldHandled(1));
    expect(python.getAttribute("data-plan")).toBe("2:brew:python@3.13");
    await user.click(screen.getByRole("button", { name: /Node\.js/ }));
    expect(python.getAttribute("data-plan")).toBe("");
    expect(screen.getAllByRole("region", { name: "Node 只读清单" })).toHaveLength(1);
  });
});

it("跨工具同步 claim 只能成功一次，迟到的旧 token 不能释放新弹窗", () => {
  render(<EnvironmentView />);
  let first!: number | null;
  let rejected!: number | null;
  act(() => {
    first = probe.dialogClaim!("node");
    rejected = probe.dialogClaim!("python");
  });
  expect(first).not.toBeNull();
  expect(rejected).toBeNull();
  const node = screen.getByRole("region", { name: "Node 只读清单" });
  expect(node.getAttribute("data-dialog-owner")).toBe("node");
  act(() => probe.dialogRelease!("python", first!));
  expect(node.getAttribute("data-dialog-owner")).toBe("node");
  act(() => probe.dialogRelease!("node", first!));
  expect(node.getAttribute("data-dialog-owner")).toBe("");
  let second!: number | null;
  act(() => {
    second = probe.dialogClaim!("node");
  });
  expect(second).not.toBe(first);
  act(() => probe.dialogRelease!("node", first!));
  expect(node.getAttribute("data-dialog-owner")).toBe("node");
  act(() => probe.dialogRelease!("node", second!));
  expect(node.getAttribute("data-dialog-owner")).toBe("");
});
