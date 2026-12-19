// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runtimeContextExecute, runtimeContextPlan, type RuntimeOverview } from "../api";
import { confirmWrite } from "../lib/confirm";
import {
  RuntimeSection,
  engineStateView,
  humanBytes,
  machineMeta,
  machineStateView,
} from "./RuntimeSection";

vi.mock("../lib/confirm", () => ({ confirmWrite: vi.fn() }));

vi.mock("../api", async () => {
  const actual = await vi.importActual<typeof import("../api")>("../api");
  return {
    ...actual,
    runtimeContextPlan: vi.fn(),
    runtimeContextExecute: vi.fn(),
  };
});

beforeEach(() => {
  vi.mocked(confirmWrite).mockReset();
  vi.mocked(confirmWrite).mockResolvedValue(true);
  vi.mocked(runtimeContextPlan).mockReset();
  vi.mocked(runtimeContextExecute).mockReset();
  // 默认返回一份可执行的计划，具体用例再按需覆盖。
  vi.mocked(runtimeContextPlan).mockResolvedValue(defaultContextPlan());
  vi.mocked(runtimeContextExecute).mockResolvedValue({
    schemaVersion: 1,
    id: "ctx-1",
    action: "switchContext",
    status: "completed",
    createdAt: 1,
    updatedAt: 2,
    steps: [],
    outcome: "contextSwitched",
    compensation: null,
  });
});

/** 默认的 context 切换计划：可执行、目标 remote-dev。 */
function defaultContextPlan() {
  return {
    schemaVersion: 1 as const,
    toolId: "node" as const,
    planId: "ctx-1",
    createdAt: 1,
    expiresAt: 2,
    snapshotGeneration: "",
    snapshotRequestId: "",
    action: "switchContext" as const,
    target: {
      providerPackage: {
        providerId: "path" as const,
        packageId: "docker-context:remote-dev",
        kind: "executable" as const,
        platform: "macos" as const,
      },
      installationId: null,
      locator: "ssh://dev@example.com",
    },
    capability: { canPreview: true, canExecute: true, reason: null },
    versionPromise: "orbstack",
    configuration: {
      path: "/Users/dev/.docker/config.json",
      canonicalPath: null,
      exists: true,
      sha256: "abc",
    },
    configurationChange: "orbstack → remote-dev",
    permission: "改写当前用户的 Docker 配置",
    rollback: "失败时把 currentContext 恢复为 orbstack",
    steps: [],
    impact: ["只改写 ~/.docker/config.json 的 currentContext"],
    configurationDiff: [],
  };
}

afterEach(cleanup);

const overview: RuntimeOverview = {
  engines: [
    {
      id: "orbstack",
      name: "OrbStack",
      kind: "Docker 兼容 + Linux 机器（仅 macOS）",
      present: true,
      state: "running",
      version: "2.2.5",
      detail: "OrbStack 正在运行",
    },
    {
      id: "docker",
      name: "Docker CLI",
      kind: "Docker 客户端 + 当前 context 指向的引擎",
      present: true,
      state: "stopped",
      version: "29.8.2",
      detail: "Docker CLI 已安装但未连接，命令会失败直到引擎启动",
    },
    {
      id: "podman",
      name: "Podman",
      kind: "无守护进程的 OCI 引擎",
      present: false,
      state: "missing",
      version: null,
      detail: "未检测到 Podman",
    },
  ],
  machines: [
    {
      engine: "OrbStack",
      name: "ubuntu",
      distro: "ubuntu",
      osRelease: "Ubuntu 24.04 LTS",
      arch: "arm64",
      state: "running",
      cpus: 4,
      memoryMib: 4096,
      isolated: false,
    },
    {
      engine: "OrbStack",
      name: "centos9",
      distro: "centos",
      osRelease: "CentOS Stream 9",
      arch: "arm64",
      state: "stopped",
      cpus: null,
      memoryMib: null,
      isolated: true,
    },
  ],
  contexts: [
    {
      name: "orbstack",
      endpoint: "unix:///Users/developer/.orbstack/run/docker.sock",
      current: true,
      error: null,
    },
    {
      name: "broken",
      endpoint: "unix:///nope.sock",
      current: false,
      error: "Cannot connect to the Docker daemon",
    },
    {
      name: "remote-dev",
      endpoint: "ssh://dev@example.com",
      current: false,
      error: null,
    },
  ],
  storage: [
    {
      engine: "OrbStack",
      path: "/Users/developer/Library/Group Containers/HUAQ24HBR6.dev.orbstack/data",
      sizeBytes: 3 * 1024 ** 3,
      approx: false,
    },
  ],
  notes: ["这里只读取现状：启动引擎、创建或删除机器、切换 context 均需另行走操作计划确认。"],
};

describe("RuntimeSection 纯函数", () => {
  it("引擎状态：unknown 不冒充 stopped，missing 有独立文案", () => {
    expect(engineStateView("running").label).toBe("运行中");
    expect(engineStateView("stopped").label).toBe("未连接");
    expect(engineStateView("unknown").label).toBe("状态未知");
    expect(engineStateView("missing").label).toBe("未安装");
    expect(engineStateView("stopped").tone).not.toBe(engineStateView("unknown").tone);
  });

  it("机器状态透传未知词而不做猜测翻译", () => {
    expect(machineStateView("Running").label).toBe("运行中");
    expect(machineStateView("stopped").label).toBe("已停止");
    expect(machineStateView("Provisioning").label).toBe("Provisioning");
    expect(machineStateView("").label).toBe("状态未知");
  });

  it("资源摘要只拼接存在的字段，缺项不补零", () => {
    expect(machineMeta(overview.machines[0])).toBe(
      "OrbStack · Ubuntu 24.04 LTS · arm64 · 4 vCPU · 4.00 GB",
    );
    // 缺 cpus/memory 时不出现 0 vCPU 之类的假数据；isolated 为 true 才追加。
    const sparse = machineMeta(overview.machines[1]);
    expect(sparse).toBe("OrbStack · CentOS Stream 9 · arm64 · 隔离网络");
    expect(sparse).not.toContain("0 vCPU");
  });

  it("字节格式与人类可读单位一致", () => {
    expect(humanBytes(512)).toBe("512 B");
    expect(humanBytes(2048)).toBe("2.0 KB");
    expect(humanBytes(3 * 1024 ** 2)).toBe("3.0 MB");
    expect(humanBytes(2 * 1024 ** 3)).toBe("2.00 GB");
  });
});

describe("RuntimeSection 渲染", () => {
  it("只列出已安装引擎，未安装的不占位", () => {
    render(<RuntimeSection data={overview} loading={false} error="" onRetry={vi.fn()} />);
    const engines = screen.getByRole("list", { name: "容器引擎列表" });
    expect(within(engines).getByText("OrbStack")).toBeTruthy();
    expect(within(engines).getByText("Docker CLI")).toBeTruthy();
    expect(within(engines).queryByText("Podman")).toBeNull();
  });

  it("渲染机器、上下文异常与数据占用，且仅允许切换可用上下文", () => {
    const onRetry = vi.fn();
    render(<RuntimeSection data={overview} loading={false} error="" onRetry={onRetry} />);

    const machines = screen.getByRole("list", { name: "Linux 机器" });
    expect(within(machines).getByText("ubuntu")).toBeTruthy();
    expect(within(machines).getByText("centos9")).toBeTruthy();

    const contexts = screen.getByRole("list", { name: "Docker 上下文" });
    expect(within(contexts).getByText("当前")).toBeTruthy();
    expect(within(contexts).getByText("异常")).toBeTruthy();
    expect(within(contexts).getByText("Cannot connect to the Docker daemon")).toBeTruthy();

    expect(screen.getByText("3.00 GB")).toBeTruthy();

    // 写能力收敛：本页唯一的写操作是「切换 context」，且只出现在非当前、
    // 且自报可用的 context 行上。启停/创建/删除一律不得出现。
    for (const forbidden of ["启动", "停止", "创建", "删除", "重启"]) {
      expect(screen.queryByRole("button", { name: new RegExp(forbidden) })).toBeNull();
    }
    // 当前 context 不提供切换按钮（切到自己没有意义）；broken 虽渲染按钮但禁用。
    const switchButtons = screen.getAllByRole("button", { name: /切换到这个 context/ });
    expect(switchButtons).toHaveLength(2);
    const enabled = switchButtons.filter((b) => !(b as HTMLButtonElement).disabled);
    expect(enabled).toHaveLength(1);
    expect(enabled[0].getAttribute("aria-label")).toContain("remote-dev");
  });

  it("异常 context 的切换按钮禁用并说明原因", () => {
    render(<RuntimeSection data={overview} loading={false} error="" onRetry={vi.fn()} />);
    const button = screen.getByRole("button", { name: /切换到这个 context：broken/ });
    expect(button).toHaveProperty("disabled", true);
    expect(button.getAttribute("title")).toContain("先启动对应引擎");
  });

  it("注意项原样展示，不折叠成正常状态", () => {
    render(<RuntimeSection data={overview} loading={false} error="" onRetry={vi.fn()} />);
    for (const note of overview.notes) {
      expect(screen.getByText(note)).toBeTruthy();
    }
  });

  it("未安装任何引擎时给出安装引导而不是空列表", () => {
    render(
      <RuntimeSection
        data={{ ...overview, engines: [], machines: [], contexts: [], storage: [] }}
        loading={false}
        error=""
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText("未检测到容器运行时")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "容器引擎列表" })).toBeNull();
  });

  it("首次读取中显示加载态，失败显示错误并可重试", () => {
    const onRetry = vi.fn();
    const { rerender } = render(<RuntimeSection data={null} loading error="" onRetry={onRetry} />);
    expect(screen.getByText("正在探测容器运行时")).toBeTruthy();

    rerender(
      <RuntimeSection data={overview} loading={false} error="orbctl 超时" onRetry={onRetry} />,
    );
    expect(screen.getByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringContaining("orbctl 超时"),
    );
    // 有旧数据时说明展示的是上次结果。
    expect(screen.getByText("当前展示上次读取的结果，请重试以获取最新状态。")).toBeTruthy();
    screen.getAllByRole("button")[0].click();
    expect(onRetry).toHaveBeenCalled();
  });
});

describe("context 切换（唯一的写操作）", () => {
  it("先预览再确认，确认后执行并刷新", async () => {
    const onSwitched = vi.fn();
    vi.mocked(confirmWrite).mockResolvedValue(true);
    render(
      <RuntimeSection
        data={overview}
        loading={false}
        error=""
        onRetry={vi.fn()}
        onSwitched={onSwitched}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /切换到这个 context：remote-dev/ }));

    await waitFor(() => expect(runtimeContextPlan).toHaveBeenCalledWith("remote-dev"));
    expect(confirmWrite).toHaveBeenCalled();
    // 确认框必须交代影响与回滚方式。
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).toContain("orbstack → remote-dev");
    expect(vi.mocked(confirmWrite).mock.calls[0][0]).toContain("只改写");
    await waitFor(() => expect(runtimeContextExecute).toHaveBeenCalledWith("ctx-1"));
    expect(await screen.findByText("已切换到 remote-dev。")).toBeTruthy();
    expect(onSwitched).toHaveBeenCalled();
  });

  it("用户取消确认时既不执行也不提示成功", async () => {
    vi.mocked(confirmWrite).mockResolvedValue(false);
    render(<RuntimeSection data={overview} loading={false} error="" onRetry={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /切换到这个 context：remote-dev/ }));

    await waitFor(() => expect(runtimeContextPlan).toHaveBeenCalled());
    expect(await screen.findByText("已取消，未做任何修改。")).toBeTruthy();
    expect(runtimeContextExecute).not.toHaveBeenCalled();
  });

  it("计划不可执行时给出原因且不弹确认", async () => {
    vi.mocked(runtimeContextPlan).mockResolvedValueOnce({
      ...defaultContextPlan(),
      capability: { canPreview: true, canExecute: false, reason: "目标 context 当前不可用" },
    });
    vi.mocked(confirmWrite).mockResolvedValue(true);
    render(<RuntimeSection data={overview} loading={false} error="" onRetry={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /切换到这个 context：remote-dev/ }));

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringContaining("目标 context 当前不可用"),
    );
    expect(confirmWrite).not.toHaveBeenCalled();
    expect(runtimeContextExecute).not.toHaveBeenCalled();
  });

  it("执行未完成时报告补偿状态而不是假装成功", async () => {
    vi.mocked(runtimeContextExecute).mockResolvedValueOnce({
      schemaVersion: 1,
      id: "ctx-1",
      action: "switchContext",
      status: "failed",
      createdAt: 1,
      updatedAt: 2,
      steps: [],
      outcome: "stepFailed",
      compensation: "completed",
    });
    const onSwitched = vi.fn();
    vi.mocked(confirmWrite).mockResolvedValue(true);
    render(
      <RuntimeSection
        data={overview}
        loading={false}
        error=""
        onRetry={vi.fn()}
        onSwitched={onSwitched}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /切换到这个 context：remote-dev/ }));

    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringContaining("已恢复原配置。"),
    );
    expect(screen.queryByText(/已切换到/)).toBeNull();
  });
});

it.each(["conflict", "failed"] as const)(
  "补偿 %s 不显示已恢复，也不能误报切换成功",
  async (compensation) => {
    vi.mocked(runtimeContextExecute).mockResolvedValueOnce({
      schemaVersion: 1,
      id: "ctx-1",
      action: "switchContext",
      status: "failed",
      createdAt: 1,
      updatedAt: 2,
      steps: [],
      outcome: "stepFailed",
      compensation,
    });
    render(<RuntimeSection data={overview} loading={false} error="" onRetry={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /切换到这个 context：remote-dev/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      compensation === "conflict" ? "未覆盖冲突内容" : "回滚失败",
    );
    expect(alert.textContent).not.toMatch(/已回滚|已恢复|已切换到/);
  },
);

it("重读运行时期间不允许并发切换 context", () => {
  render(<RuntimeSection data={overview} loading error="" onRetry={vi.fn()} />);
  const button = screen.getByRole("button", { name: /切换到这个 context：remote-dev/ });
  expect(button).toHaveProperty("disabled", true);
  fireEvent.click(button);
  expect(runtimeContextPlan).not.toHaveBeenCalled();
});

it("distinguishes each reported machine-list outcome without deriving it from Docker context", () => {
  render(
    <RuntimeSection
      data={{
        ...overview,
        machines: [],
        machineReports: [
          { provider: "OrbStack", coverage: "reportedEmpty" },
          { provider: "Colima", coverage: "invalid" },
          { provider: "Podman", coverage: "unavailable" },
        ],
      }}
      loading={false}
      error=""
      onRetry={vi.fn()}
    />,
  );
  const review = within(screen.getByRole("region", { name: "本机虚拟机清单核对" }));
  expect(review.getByText("OrbStack：本次返回空清单")).toBeTruthy();
  expect(review.getByText("Colima：本次清单不完整或格式不可核对")).toBeTruthy();
  expect(review.getByText("Podman：本次清单不可用")).toBeTruthy();
  expect(review.queryByText("remote-dev")).toBeNull();
  expect(runtimeContextPlan).not.toHaveBeenCalled();
});
