// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkMise, getEnvInfo, systemStats, type SystemStats } from "../api";
import { clearEnvInfoCache } from "../lib/envInfo";
import { allModules, Modules } from "../lib/modules";
import { appendSample, sample } from "../lib/resourceHistory";
import { open } from "@tauri-apps/plugin-dialog";
import Dashboard from "./Dashboard";
import ResourceChart from "./ResourceChart";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("../api", () => ({
  systemStats: vi.fn(),
  checkMise: vi.fn(),
  getEnvInfo: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const stats: SystemStats = {
  cpuUsage: 12,
  cpuCores: 8,
  cpuBrand: "Apple M3",
  memoryTotalGb: 16,
  memoryUsedGb: 6,
  memoryPercent: 38,
  memories: [],
  storage: [],
  disks: [{ name: "disk1", model: null, totalGb: 512, availableGb: 200, percent: 61 }],
  battery: null,
  gpus: [],
  interfaces: [],
  osName: "macOS",
  hostName: "test",
};

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  clearEnvInfoCache();
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.mocked(systemStats).mockResolvedValue(stats);
  vi.mocked(checkMise).mockResolvedValue({ installed: true, version: "2024.1.1" });
  vi.mocked(getEnvInfo).mockResolvedValue({
    mise_version: "2024.1.1",
    git_version: "2.45.0",
    os: { name: "macOS", version: "15.0", arch: "arm64" },
    pkg: [],
  });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  setHidden(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Dashboard 采样调度", () => {
  it("窗口聚焦时每 2 秒采样一次", async () => {
    render(<Dashboard onNavigate={() => {}} />);
    await flush();
    expect(vi.mocked(systemStats)).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(vi.mocked(systemStats)).toHaveBeenCalledTimes(2);
  });

  it("窗口失焦后降到 10 秒一次，并显示低频采样", async () => {
    render(<Dashboard onNavigate={() => {}} />);
    await flush();

    vi.mocked(document.hasFocus).mockReturnValue(false);
    await act(async () => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(screen.getByText("低频采样")).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(vi.mocked(systemStats)).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(vi.mocked(systemStats)).toHaveBeenCalledTimes(2);
  });

  it("窗口隐藏时停止采样，回到前台立即补一次", async () => {
    render(<Dashboard onNavigate={() => {}} />);
    await flush();

    setHidden(true);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(vi.mocked(systemStats)).toHaveBeenCalledTimes(1);

    setHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(vi.mocked(systemStats)).toHaveBeenCalledTimes(2);
  });
});

const navigate = vi.fn();
const tick = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

describe("环境概览", () => {
  it("暂停或离开概览时停止采样，恢复时补采", async () => {
    const page = render(<Dashboard onNavigate={navigate} />);
    await tick(2000);
    expect(systemStats).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "暂停采样" }));
    await tick(8000);
    expect(systemStats).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "继续采样" }));
    await tick(0);
    expect(systemStats).toHaveBeenCalledTimes(3);
    page.rerender(<Dashboard active={false} onNavigate={navigate} />);
    await tick(10000);
    expect(systemStats).toHaveBeenCalledTimes(3);
    page.rerender(<Dashboard active onNavigate={navigate} />);
    await tick(0);
    expect(systemStats).toHaveBeenCalledTimes(4);
  });

  it("刷新失败保留上次数据并去重报错，手动重试强制重读后恢复", async () => {
    render(<Dashboard onNavigate={navigate} />);
    await tick(0);
    vi.mocked(systemStats).mockRejectedValueOnce("设备离线");
    vi.mocked(checkMise).mockRejectedValueOnce("环境不可用");
    vi.mocked(getEnvInfo).mockRejectedValueOnce("环境不可用");
    const button = screen.getByRole("button", { name: "刷新系统和环境信息" });
    fireEvent.click(button);
    await tick(0);
    expect(screen.getByText(/当前显示上次采样数据/)).toBeTruthy();
    expect(screen.getByText(/部分信息未能更新/).textContent?.match(/环境不可用/g)).toHaveLength(1);
    expect(screen.getByText("2.45.0")).toBeTruthy();
    fireEvent.click(button);
    await tick(0);
    expect(getEnvInfo).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "检查环境健康状况" }));
    expect(navigate).toHaveBeenCalledWith("doctor");
  });

  it("初次读取失败可重试，缺少磁盘、网卡读数时不给出零使用量", async () => {
    vi.mocked(systemStats)
      .mockRejectedValueOnce("离线")
      .mockResolvedValue({ ...stats, disks: [] });
    render(<Dashboard onNavigate={navigate} />);
    await tick(0);
    fireEvent.click(screen.getByRole("button", { name: "重新检测" }));
    await tick(0);
    fireEvent.click(screen.getByRole("button", { name: "磁盘" }));
    expect(screen.getByRole("status").textContent).toContain("未读取到磁盘容量");
    fireEvent.click(screen.getByRole("button", { name: "网络下行" }));
    expect(screen.getByRole("status").textContent).toContain("未检测到网卡");
  });

  it("按时间筛选曲线，缺测处断开，键盘可访问每个时间点和网络双向速率", () => {
    const history = [0, 2000, 88000, 90000].map((time, index) => ({
      ...sample(stats, time),
      cpu: index * 10,
      rx: 1024,
      tx: 512,
    }));
    const page = render(<ResourceChart metric="cpu" history={history} />);
    const slider = screen.getByRole("slider");
    expect(slider.getAttribute("aria-valuemax")).toBe("2");
    fireEvent.click(screen.getByRole("button", { name: "5 分钟" }));
    expect(slider.getAttribute("aria-valuemax")).toBe("4");
    expect(slider.querySelector("path[stroke]")?.getAttribute("d")?.match(/M/g)).toHaveLength(2);
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    expect(slider.getAttribute("aria-valuetext")).toContain("20.0%");
    fireEvent.keyDown(slider, { key: "Home" });
    expect(slider.getAttribute("aria-valuenow")).toBe("1");
    page.rerender(<ResourceChart metric="rx" history={history} />);
    expect(slider.getAttribute("aria-valuetext")).toContain("下行 1.0 KB/s 上行 512 B/s");
    expect(slider.querySelectorAll("path[stroke]")).toHaveLength(2);
  });

  it("合并相同时间的读数，移除过期读数和系统回拨后的未来点", () => {
    const history = [0, 2000, 300001, 400000].map((time) => sample(stats, time));
    const next = sample({ ...stats, cpuUsage: 75 }, 300001);
    expect(appendSample(history, next)).toEqual([history[1], next]);
  });
});

it("首屏提供安装和切换入口，按需展开曲线，折叠后继续采样", async () => {
  render(<Dashboard onNavigate={navigate} />);
  await tick(2000);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  click("安装软件");
  expect(navigate).toHaveBeenCalledWith("software");
  click("切换版本");
  expect(navigate).toHaveBeenCalledWith("managed");
  expect(screen.queryByRole("slider")).toBeNull();
  click("CPU");
  expect(screen.getByRole("slider")).toBeTruthy();
  click("收起趋势");
  expect(screen.queryByRole("slider")).toBeNull();
  await tick(2000);
  click("查看趋势");
  expect(screen.getByRole("slider").getAttribute("aria-valuemax")).toBe("3");
});

it("首次打开项目可直接选目录，取消不跳转，预览只导航到示例项目", async () => {
  const projects = { recent: [], openProject: vi.fn(), openAi: vi.fn(), forgetProject: vi.fn() };
  const page = render(<Dashboard onNavigate={navigate} projects={projects} />);
  await flush();
  const pick = () => fireEvent.click(screen.getByRole("button", { name: /打开项目/ }));
  vi.mocked(open).mockResolvedValueOnce(null).mockResolvedValueOnce("/work/api");
  pick();
  await flush();
  expect(projects.openProject).not.toHaveBeenCalled();
  pick();
  await flush();
  expect(projects.openProject).toHaveBeenCalledWith("/work/api");
  page.rerender(<Dashboard onNavigate={navigate} projects={projects} initialHistory={[]} />);
  pick();
  expect(navigate).toHaveBeenCalledWith("projects");
  expect(open).toHaveBeenCalledTimes(2);
});

it("最近项目按路径单独打开配置、进入 AI 或移除记录", async () => {
  const projects = {
    recent: ["/work/api", "/other/api"],
    openProject: vi.fn(),
    openAi: vi.fn(),
    forgetProject: vi.fn(),
  };
  render(<Dashboard onNavigate={navigate} projects={projects} />);
  await flush();
  fireEvent.click(screen.getByTitle("/work/api"));
  fireEvent.click(screen.getByRole("button", { name: "打开 /other/api 的 AI 配置" }));
  fireEvent.click(screen.getByRole("button", { name: "从最近项目移除 /work/api" }));
  expect(projects.openProject).toHaveBeenCalledWith("/work/api");
  expect(projects.openAi).toHaveBeenCalledWith("/other/api");
  expect(projects.forgetProject).toHaveBeenCalledWith("/work/api");
  expect(open).not.toHaveBeenCalled();
});

it("内存环使用实际百分比并直达内存趋势，硬件详情保留系统和存储读数", async () => {
  render(<Dashboard onNavigate={navigate} />);
  await tick(2000);
  const dial = screen.getByRole("button", { name: "内存占用 38%，查看趋势" });
  expect(dial.querySelector("circle[pathLength='100']")?.getAttribute("stroke-dasharray")).toBe(
    "38 100",
  );
  fireEvent.click(dial);
  expect(screen.getByRole("button", { name: "内存" }).getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("slider")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "硬件详情" }));
  const dialog = screen.getByRole("dialog", { name: "硬件详情" });
  expect(dialog.textContent).toContain("macOS 15.0");
  expect(dialog.textContent).toContain("200.0 GB 可用，共 512.0 GB");
});

it("本地时钟在分钟边界跨日，离开概览停止时钟和系统采样，返回时对时", async () => {
  vi.setSystemTime(new Date(2026, 11, 13, 23, 59, 59));
  const page = render(<Dashboard onNavigate={navigate} />);
  await flush();
  expect(screen.getByText("23:59")).toBeTruthy();
  await tick(1000);
  expect(screen.getByText("00:00").parentElement?.textContent).toContain("星期一");
  page.rerender(<Dashboard onNavigate={navigate} active={false} />);
  await tick(61000);
  expect(screen.getByText("00:00")).toBeTruthy();
  expect(systemStats).toHaveBeenCalledTimes(1);
  page.rerender(<Dashboard onNavigate={navigate} />);
  await flush();
  expect(screen.getByText("00:01")).toBeTruthy();
});

it("仅 AI 模式无监控读数或开发环境探测，保留项目与提示词入口", async () => {
  const onNavigate = vi.fn();
  const enabled = { ...allModules, development: false, maintenance: false, containers: false };
  render(
    <Modules.Provider value={{ enabled }}>
      <Dashboard onNavigate={onNavigate} />
    </Modules.Provider>,
  );
  await tick(70000);
  expect(systemStats).not.toHaveBeenCalled();
  expect(checkMise).not.toHaveBeenCalled();
  expect(getEnvInfo).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: /内存占用/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "安装软件" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "项目提示词" }));
  expect(onNavigate).toHaveBeenCalledWith("prompt");
  fireEvent.click(screen.getByRole("button", { name: "功能模块" }));
  expect(onNavigate).toHaveBeenCalledWith("settings");
});
