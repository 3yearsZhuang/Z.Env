// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RuntimeOverview } from "../api";
import {
  RuntimeSection,
  engineStateView,
  humanBytes,
  machineMeta,
  machineStateView,
} from "./RuntimeSection";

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

  it("渲染机器、上下文异常与数据占用，且不提供任何写操作按钮", () => {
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

    // 只读承诺：除了「刷新」，不得出现启停/创建/删除入口。
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveProperty("textContent", "刷新");
    for (const forbidden of ["启动", "停止", "创建", "删除", "切换"]) {
      expect(screen.queryByRole("button", { name: new RegExp(forbidden) })).toBeNull();
    }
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
