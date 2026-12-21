// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkMise, getEnvInfo, systemStats, type SystemStats } from "../api";
import { clearEnvInfoCache } from "../lib/envInfo";
import { allModules, Modules } from "../lib/modules";
import { appendSample, sample } from "../lib/resourceHistory";
import { open } from "@tauri-apps/plugin-dialog";
import Dashboard from "./Dashboard";
import OverviewStart from "./OverviewStart";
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
  const page = render(
    <OverviewStart onNavigate={navigate} openProject={projects.openProject} preview={false} />,
  );
  await flush();
  const pick = () => fireEvent.click(screen.getByRole("button", { name: /打开项目/ }));
  vi.mocked(open).mockResolvedValueOnce(null).mockResolvedValueOnce("/work/api");
  pick();
  await flush();
  expect(projects.openProject).not.toHaveBeenCalled();
  pick();
  await flush();
  expect(projects.openProject).toHaveBeenCalledWith("/work/api");
  page.rerender(<OverviewStart onNavigate={navigate} openProject={projects.openProject} preview />);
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
  fireEvent.click(screen.getByRole("button", { name: "最近项目" }));
  expect(screen.getByRole("button", { name: "打开 /work/api" }).textContent).toContain("/work");
  expect(screen.getByRole("button", { name: "打开 /other/api" }).textContent).toContain("/other");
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
  const layoutKey = "zenv:overview-layout:v2";
  fireEvent.click(screen.getByRole("button", { name: "内存" }));
  expect(screen.getByRole("slider")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "收起趋势" }));
  fireEvent.click(screen.getByRole("button", { name: "编辑布局" }));
  fireEvent.click(screen.getByRole("button", { name: "改用独立卡片" }));
  fireEvent.click(screen.getByRole("button", { name: "保存布局" }));
  localStorage.removeItem(layoutKey);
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

it("本地时钟跨日和切页持续计时，离开概览仍会停止系统采样，窗口恢复可见时对时", async () => {
  vi.setSystemTime(new Date(2026, 11, 13, 23, 59, 59));
  const shell = (active: boolean) => (
    <>
      <OverviewStart onNavigate={navigate} preview />
      <Dashboard onNavigate={navigate} active={active} />
    </>
  );
  const page = render(shell(true));
  await flush();
  expect(screen.getByText("23:59")).toBeTruthy();
  await tick(1000);
  expect(screen.getByText("00:00").parentElement?.textContent).toContain("星期一");
  page.rerender(shell(false));
  await tick(61000);
  expect(screen.getByText("00:01")).toBeTruthy();
  expect(systemStats).toHaveBeenCalledTimes(1);
  setHidden(true);
  fireEvent(document, new Event("visibilitychange"));
  await tick(61000);
  expect(screen.getByText("00:01")).toBeTruthy();
  setHidden(false);
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.getByText("00:02")).toBeTruthy();
  page.rerender(shell(true));
  await flush();
  expect(systemStats).toHaveBeenCalledTimes(2);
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

it("首屏指标展示真实容量和上行速率，区分零流量与缺少网卡", async () => {
  vi.mocked(systemStats).mockResolvedValueOnce({
    ...stats,
    interfaces: [{ name: "en0", rxRate: 0, txRate: 2048, totalRx: 0, totalTx: 0 }],
  });
  render(<Dashboard onNavigate={navigate} />);
  await flush();
  const button = (name: string) => screen.getByRole("button", { name });
  expect(button("CPU").textContent).toContain("8 核心");
  expect(button("内存").textContent).toContain("共 16 GB");
  expect(button("磁盘").textContent).toContain("共 512 GB");
  expect(button("网络下行").textContent).toContain("0B/s");
  expect(button("网络下行").textContent).toContain("上行 2.0 KB/s");
  await tick(2000);
  expect(button("网络下行").textContent).toContain("—");
  expect(button("网络下行").getAttribute("aria-description")).toContain("未检测到网卡");
});

it("工作台按模块提供单行快捷操作，保留历史和快速跳转", async () => {
  const openSearch = vi.fn();
  const enabled = { ...allModules, ai: false };
  render(
    <Modules.Provider value={{ enabled }}>
      <OverviewStart onNavigate={navigate} preview openSearch={openSearch} />
      <Dashboard onNavigate={navigate} />
    </Modules.Provider>,
  );
  await flush();
  const button = (name: string) => screen.getByRole("button", { name });
  expect(screen.queryByRole("button", { name: "配置 AI 工具" })).toBeNull();
  expect(button("Docker 容器").textContent).toBe("Docker 容器");
  fireEvent.click(button("Docker 容器"));
  expect(navigate).toHaveBeenCalledWith("docker");
  fireEvent.click(button("开发环境"));
  expect(button("开发环境").getAttribute("aria-pressed")).toBe("true");
  expect(screen.queryByRole("button", { name: "Docker 容器" })).toBeNull();
  fireEvent.click(button("操作历史"));
  expect(navigate).toHaveBeenCalledWith("history");
  fireEvent.click(button("常用操作"));
  expect(button("安装软件").textContent).toBe("安装软件");
  fireEvent.click(button("快速跳转"));
  expect(openSearch).toHaveBeenCalledOnce();
});

it("监控关闭时摘要保留实测 Git 版本，未安装 mise 不填充介绍文字", async () => {
  vi.mocked(checkMise).mockResolvedValue({ installed: false, version: null });
  const enabled = { ...allModules, maintenance: false };
  render(
    <Modules.Provider value={{ enabled }}>
      <Dashboard onNavigate={navigate} />
    </Modules.Provider>,
  );
  await flush();
  expect(systemStats).not.toHaveBeenCalled();
  expect(screen.getByText(/^Git$/, { selector: "p" }).textContent).toContain("2.45.0");
  fireEvent.click(screen.getByRole("button", { name: "开发环境" }));
  expect(screen.getByRole("link", { name: "查看安装指南" })).toBeTruthy();
  expect(screen.queryByText("运行时版本、环境变量与软件安装")).toBeNull();
});

it("restores grouped overview and explicitly saves, cancels, or resets independent cards", async () => {
  const key = "zenv:overview-layout:v2";
  const legacy = "zenv:overview-layout:v1";
  localStorage.removeItem(key);
  localStorage.removeItem(legacy);
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  let page = render(<Dashboard onNavigate={navigate} />);
  try {
    await flush();
    expect(screen.getByRole("region", { name: "设备" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "资源监测" })).toBeTruthy();
    click("编辑布局");
    click("改用独立卡片");
    click("前移 CPU 用量");
    fireEvent.change(screen.getByRole("combobox", { name: "CPU 用量宽度" }), {
      target: { value: "wide" },
    });
    click("隐藏 磁盘容量");
    click("保存布局");
    expect(JSON.parse(localStorage.getItem(key)!).cards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "cpu", size: "wide" }),
        expect.objectContaining({ id: "disk", visible: false }),
      ]),
    );
    expect(screen.queryByRole("button", { name: "磁盘" })).toBeNull();
    const previous = JSON.stringify({
      schemaVersion: 1,
      cards: [{ id: "network", visible: false, size: "wide" }],
    });
    localStorage.setItem(legacy, previous);
    page.unmount();
    page = render(<Dashboard onNavigate={navigate} />);
    await flush();
    expect(screen.queryByRole("button", { name: "磁盘" })).toBeNull();
    click("编辑布局");
    click("恢复默认");
    click("取消调整");
    expect(screen.queryByRole("button", { name: "磁盘" })).toBeNull();
    click("编辑布局");
    click("恢复默认");
    click("保存布局");
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ schemaVersion: 2, mode: "grouped" });
    expect(localStorage.getItem(legacy)).toBe(previous);
    expect(screen.getByRole("region", { name: "资源监测" })).toBeTruthy();
    click("安装软件");
    expect(navigate).toHaveBeenCalledWith("software");
  } finally {
    localStorage.removeItem(key);
    localStorage.removeItem(legacy);
  }
});

it("布局调整使用线性图标而不是装饰性字符，控制名称保持可读", async () => {
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const key = "zenv:overview-layout:v2";
  const legacy = "zenv:overview-layout:v1";
  localStorage.removeItem(key);
  localStorage.removeItem(legacy);
  try {
    render(<Dashboard onNavigate={navigate} />);
    await flush();
    click("编辑布局");
    click("改用独立卡片");
    const drag = screen.getAllByLabelText(/^拖动 /)[0];
    expect(drag.querySelector("svg")).toBeTruthy();
    expect(drag.textContent).not.toContain("⠿");
    expect(screen.getByRole("button", { name: "前移 CPU 用量" }).textContent).not.toContain("↑");
    expect(screen.getByRole("button", { name: "后移 CPU 用量" }).textContent).not.toContain("↓");
  } finally {
    localStorage.removeItem(key);
    localStorage.removeItem(legacy);
  }
});
