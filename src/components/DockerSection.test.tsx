// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { confirmWrite } from "../lib/confirm";
import {
  containerTarget,
  dockerContainers,
  dockerPlan,
  dockerExecute,
  dockerStats,
  dockerLogs,
  type DockerInventory,
} from "../api/docker";
import DockerSection from "./DockerSection";
import ServicesCachesView from "./ServicesCachesView";
import { useWorkspaceSearch, WorkspaceSearchProvider } from "./WorkspaceSearch";
import { allModules, Modules } from "../lib/modules";

vi.mock("../lib/confirm", () => ({ confirmWrite: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../api", () => ({
  serviceList: vi.fn(),
  cacheList: vi.fn(),
  runtimeOverview: vi.fn(),
  errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

const row = {
  id: "a".repeat(64),
  name: "web-1",
  state: "running",
  image: "api:dev",
  status: "Up 2 hours (healthy)",
  ports: "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp",
  project: "demo",
  service: "web",
};
const data: DockerInventory = {
  context: "local",
  engineKey: "b".repeat(64),
  canManage: true,
  overrideSource: null,
  containers: [
    row,
    { ...row, id: "c".repeat(64), name: "worker", ports: "", status: "Up 10 minutes (unhealthy)" },
    {
      ...row,
      id: "d".repeat(64),
      name: "db",
      state: "exited",
      image: "postgres",
      status: "Exited (1)",
      ports: "",
      service: "",
      project: "",
    },
    {
      ...row,
      id: "e".repeat(64),
      name: "cache",
      state: "paused",
      status: "Up 2 hours (Paused)",
      ports: "",
    },
  ],
};
const target = containerTarget(data, row);
const plan = {
  planId: "docker-abc-1",
  target,
  action: "stop" as const,
  context: "local",
  expiresAt: Date.now() + 120000,
};
const record = {
  schemaVersion: 1,
  id: plan.planId,
  action: "stopContainer",
  status: "completed",
  outcome: "verified",
  steps: ["preflight", "command", "verify"].map((kind) => ({ kind, status: "completed" })),
};
const props = {
  active: true,
  data,
  loading: false,
  error: "",
  reload: vi.fn().mockResolvedValue(undefined),
  openRuntime: vi.fn(),
};
const button = (name: string) => screen.getByRole("button", { name });
const call = vi.mocked(invoke);
beforeEach(() => {
  vi.resetAllMocks();
  props.reload.mockResolvedValue(undefined);
  vi.mocked(confirmWrite).mockResolvedValue(true);
});
afterEach(cleanup);
it("按 Compose、端口和异常筛选，状态决定可选动作", () => {
  render(<DockerSection {...props} />);
  expect(screen.getByText("8080 → 80")).toBeTruthy();
  expect(button("启动 db")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "停止 cache" })).toBeNull();
  fireEvent.change(screen.getByRole("combobox", { name: "容器状态" }), {
    target: { value: "warning" },
  });
  expect(screen.getByText("健康检查失败")).toBeTruthy();
  expect(screen.getByText("异常退出")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox", { name: "Compose 项目" }), {
    target: { value: "demo" },
  });
  expect(screen.queryByText("异常退出")).toBeNull();
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "8080" } });
  fireEvent.click(button("清除筛选"));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "8080" } });
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
  fireEvent.click(button("local"));
  expect(props.openRuntime).toHaveBeenCalledOnce();
  expect(call).not.toHaveBeenCalled();
});
it("只在打开时读取日志，筛选只在本地进行，迟到的日志不会覆盖资源采样", async () => {
  let finish!: (value: unknown) => void;
  call
    .mockResolvedValueOnce({ id: row.id, lines: ["ready", "<script>not html</script>"] })
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({
      id: row.id,
      cpu: "2.1%",
      memory: "100 MiB",
      network: "0/0",
      disk: "0/0",
      pids: "4",
    });
  render(
    <StrictMode>
      <DockerSection {...props} />
    </StrictMode>,
  );
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(button("查看 web-1 日志"));
  const dialog = within(await screen.findByRole("dialog"));
  const lines = await dialog.findByLabelText("容器日志内容");
  expect(lines.textContent).toContain("<script>");
  expect(lines.childElementCount).toBe(0);
  fireEvent.change(dialog.getByRole("searchbox"), { target: { value: "READY" } });
  expect(lines.textContent).toBe("ready");
  expect(call).toHaveBeenCalledExactlyOnceWith("docker_container_logs", { target });
  fireEvent.click(dialog.getByRole("button", { name: "刷新" }));
  await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  fireEvent.click(button("概览与资源"));
  expect(await dialog.findByText("2.1%")).toBeTruthy();
  await act(async () => finish({ id: row.id, lines: ["late"] }));
  expect(screen.queryByText("late")).toBeNull();
  expect(call).toHaveBeenLastCalledWith("docker_container_stats", { target });
  fireEvent.click(button("关闭"));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("停用的容器只读元数据，日志失败可重试", async () => {
  call.mockRejectedValueOnce("日志不可用").mockResolvedValueOnce({ id: "d".repeat(64), lines: [] });
  render(<DockerSection {...props} />);
  fireEvent.click(button("查看 db 详情"));
  expect(await screen.findByText(/只有运行中的容器/)).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
  fireEvent.click(button("日志"));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "日志不可用");
  fireEvent.click(button("重试"));
  expect(await screen.findByText("当前没有日志")).toBeTruthy();
});
it("刷新过程中或失败后禁止使用旧数据，模拟环境禁止所有变更", () => {
  const { rerender } = render(<DockerSection {...props} loading />);
  expect(button("停止 web-1")).toHaveProperty("disabled", true);
  rerender(<DockerSection {...props} error="超时" />);
  expect(button("查看 web-1 日志")).toHaveProperty("disabled", true);
  expect(screen.getByRole("alert").textContent).toContain("上次清单已失效");
  rerender(<DockerSection {...props} data={{ ...data, canManage: false }} />);
  for (const name of ["停止 web-1", "重启 web-1", "启动 db"])
    expect(button(name)).toHaveProperty("disabled", true);
  expect(button("查看 db 日志")).toHaveProperty("disabled", false);
  expect(call).not.toHaveBeenCalled();
});
it("确认前只预览，明确容器和影响，确认后只提交签发的 ID 并刷新一次", async () => {
  call.mockResolvedValueOnce(plan).mockResolvedValueOnce(record);
  let confirm!: (answer: boolean) => void;
  vi.mocked(confirmWrite).mockReturnValueOnce(
    new Promise((resolve) => {
      confirm = resolve;
    }),
  );
  render(<DockerSection {...props} />);
  const stop = button("停止 web-1");
  fireEvent.click(stop);
  fireEvent.click(stop);
  await waitFor(() => expect(confirmWrite).toHaveBeenCalledOnce());
  expect(call).toHaveBeenCalledExactlyOnceWith("docker_container_plan", { target, action: "stop" });
  const [message, options] = vi.mocked(confirmWrite).mock.calls[0];
  expect(message).toMatch(/local.*web-1.*aaaaaaaaaaaa/);
  expect(message).toContain("中断");
  expect(options?.okLabel).toBe("停止");
  await act(async () => confirm(true));
  expect(call).toHaveBeenLastCalledWith("docker_container_execute", { planId: plan.planId });
  expect(await screen.findByText(/状态核对通过/)).toBeTruthy();
  expect(props.reload).toHaveBeenCalledOnce();
});
it.each(["cancel", "leave", "changed"])(
  "取消、切页或更换引擎使待确认请求失效 · %s",
  async (scenario) => {
    call.mockResolvedValueOnce(plan);
    let finish!: (answer: boolean) => void;
    vi.mocked(confirmWrite).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { rerender } = render(<DockerSection {...props} />);
    fireEvent.click(button("停止 web-1"));
    await waitFor(() => expect(confirmWrite).toHaveBeenCalledOnce());
    if (scenario === "leave") rerender(<DockerSection {...props} active={false} />);
    if (scenario === "changed")
      rerender(<DockerSection {...props} data={{ ...data, engineKey: "e".repeat(64) }} />);
    await act(async () => finish(scenario !== "cancel"));
    expect(call).toHaveBeenCalledOnce();
    expect(props.reload).not.toHaveBeenCalled();
    expect(screen.queryByText(/状态核对通过/)).toBeNull();
  },
);
it.each([
  { context: "other" },
  { target: { ...target, id: "f".repeat(64) } },
  { target: { ...target, engineKey: "e".repeat(64) } },
  { action: "start" },
  { expiresAt: 0 },
])("拒绝错位或过期的计划 %#", async (delta) => {
  call.mockResolvedValueOnce({ ...plan, ...delta });
  await expect(dockerPlan(data, row, "stop")).rejects.toThrow(/不一致或已过期/);
  expect(call).toHaveBeenCalledOnce();
});
it.each([{ status: "partial" }, { steps: [] }, { action: "startContainer" }, { id: "other" }])(
  "拒绝不匹配或缺少核验的执行结果 %#",
  async (delta) => {
    call.mockResolvedValueOnce({ ...record, ...delta });
    await expect(dockerExecute(plan)).rejects.toThrow();
  },
);
it("拒绝重复标识、跨容器采样和超长日志", async () => {
  call
    .mockResolvedValueOnce({ ...data, containers: [row, row] })
    .mockResolvedValueOnce({ id: "wrong", lines: ["secret"] })
    .mockResolvedValueOnce({ id: row.id, lines: Array(121).fill("a") })
    .mockResolvedValueOnce({ id: "wrong" });
  await expect(dockerContainers()).rejects.toThrow(/重复/);
  await expect(dockerLogs(target)).rejects.toThrow();
  await expect(dockerLogs(target)).rejects.toThrow();
  await expect(dockerStats(target)).rejects.toThrow();
});
it("容器页每次进入重读，新引擎不继承上个引擎的筛选", async () => {
  call
    .mockResolvedValueOnce(data)
    .mockResolvedValueOnce({ ...data, context: "other", engineKey: "f".repeat(64) });
  const selectSection = vi.fn();
  const mount = (section: "docker" | "containers") => (
    <StrictMode>
      <ServicesCachesView section={section} selectSection={selectSection} />
    </StrictMode>
  );
  const { rerender } = render(mount("docker"));
  await screen.findByRole("button", { name: "停止 web-1" });
  expect(call).toHaveBeenCalledExactlyOnceWith("docker_containers");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no-match" } });
  rerender(mount("containers"));
  rerender(mount("docker"));
  await screen.findByRole("button", { name: "other" });
  await waitFor(() => expect(screen.getByRole("searchbox")).toHaveProperty("value", ""));
  expect(call).toHaveBeenCalledTimes(2);
});

it("expires the list, the pin and the comparison without any automatic Docker request", async () => {
  call.mockImplementation(async () => ({
    ...data,
    containers: [{ ...row, state: call.mock.calls.length === 4 ? "exited" : "running" }],
  }));
  vi.useFakeTimers();
  try {
    await act(async () => {
      render(
        <StrictMode>
          <Modules.Provider value={{ enabled: allModules }}>
            <ServicesCachesView section="docker" selectSection={vi.fn()} />
          </Modules.Provider>
        </StrictMode>,
      );
    });
    const expire = async (reads: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_001);
      });
      expect(screen.getByText(/清单已过期/)).toBeTruthy();
      expect(
        screen.queryByText(/暂存当前清单|刷新并比较清单|两次清单|只查看本次变化|返回标准清单/),
      ).toBeNull();
      expect(call).toHaveBeenCalledTimes(reads);
    };
    const refresh = async () => {
      await act(async () => {
        fireEvent.click(button("刷新 Docker 容器"));
      });
      fireEvent.click(button("暂存当前清单"));
    };
    expect(button("暂存当前清单")).toBeTruthy();
    await expire(1);
    await refresh();
    expect(button("刷新并比较清单")).toBeTruthy();
    await expire(2);
    await refresh();
    await act(async () => {
      fireEvent.click(button("刷新并比较清单"));
    });
    fireEvent.click(button("只查看本次变化的容器"));
    await expire(4);
    expect(button("启动 web-1")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

it("compares an explicit, still-current Docker list only within one connection", async () => {
  let lists = 0;
  let changeSearch: ((value: string) => void) | undefined;
  function SearchProbe() {
    changeSearch = useWorkspaceSearch()?.scopes.docker?.change;
    return null;
  }
  call.mockImplementation(async (command) => {
    expect(command).toBe("docker_containers");
    if (++lists === 1) return { ...data };
    if (lists === 2) return { ...data, engineKey: "f".repeat(64) };
    return {
      ...data,
      engineKey: "f".repeat(64),
      containers: [
        { ...row, state: "exited" },
        data.containers[1],
        data.containers[3],
        { ...row, id: "9".repeat(64), name: "newly-visible" },
      ],
    };
  });
  render(
    <StrictMode>
      <Modules.Provider value={{ enabled: allModules }}>
        <WorkspaceSearchProvider>
          <SearchProbe />
          <ServicesCachesView section="docker" selectSection={vi.fn()} />
        </WorkspaceSearchProvider>
      </Modules.Provider>
    </StrictMode>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "暂存当前清单" }));
  expect(lists).toBe(1);
  fireEvent.click(button("刷新并比较清单"));
  await waitFor(() => expect((button("暂存当前清单") as HTMLButtonElement).disabled).toBe(false));
  expect(lists).toBe(2);
  expect(screen.queryByText(/两次清单/)).toBeNull();
  fireEvent.click(button("暂存当前清单"));
  fireEvent.click(button("刷新并比较清单"));
  await screen.findByText(/仅本次可见 1，本次未见 1，状态不同 1/);
  const previousSearch = changeSearch;
  const heldFilter = (name: string) => {
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name });
    const key = Object.keys(select).find((k) => k.startsWith("__reactProps$"))!;
    return (
      Reflect.get(select, key) as { onChange: (event: { target: { value: string } }) => void }
    ).onChange;
  };
  const oldProject = heldFilter("Compose 项目");
  const oldState = heldFilter("容器状态");

  expect(previousSearch).toBeTypeOf("function");
  fireEvent.click(button("只查看本次变化的容器"));
  expect(changeSearch).toBeUndefined();
  act(() => {
    previousSearch?.("no-match");
    oldProject({ target: { value: "demo" } });
    oldState({ target: { value: "stopped" } });
  });
  expect(button("查看 newly-visible 详情")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "查看 worker 详情" })).toBeNull();
  expect(screen.queryByRole("button", { name: "启动 web-1" })).toBeNull();
  fireEvent.click(button("返回标准清单"));
  expect(button("查看 worker 详情")).toBeTruthy();
  expect(changeSearch).toBeTypeOf("function");
  act(() => {
    oldProject({ target: { value: "demo" } });
    oldState({ target: { value: "stopped" } });
  });
  expect(screen.getByRole("combobox", { name: "Compose 项目" })).toHaveProperty("value", "");
  expect(screen.getByRole("combobox", { name: "容器状态" })).toHaveProperty("value", "");
  expect(lists).toBe(3);
  expect(confirmWrite).not.toHaveBeenCalled();
});

it("copies only the current unique Docker loopback mapping using the accepted list", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const visible = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const timer = vi.spyOn(window, "setTimeout");
  const mapping = "127.0.0.1:54321->5432/tcp";
  call.mockImplementation(async (command) => {
    if (command === "docker_containers")
      return { ...data, containers: [{ ...row, ports: mapping }, data.containers[1]] };
    if (command === "docker_container_stats")
      return { id: row.id, cpu: "", memory: "", network: "", disk: "", pids: "" };
    if (command === "docker_container_logs") return { id: row.id, lines: [] };
    throw new Error("unexpected command " + command);
  });
  try {
    render(
      <StrictMode>
        <Modules.Provider value={{ enabled: allModules }}>
          <ServicesCachesView section="docker" selectSection={vi.fn()} />
        </Modules.Provider>
      </StrictMode>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "查看 web-1 详情" }));
    const copy = await screen.findByRole("button", { name: "复制回环地址" });
    const prop = Object.keys(copy).find((key) => key.startsWith("__reactProps$"))!;
    const held = (Reflect.get(copy, prop) as { onClick: () => void }).onClick;
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(copy);
    await screen.findByText("已复制回环地址。");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("127.0.0.1:54321");
    visible.mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    visible.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "日志" }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("docker_container_logs", expect.anything()),
    );
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "概览与资源" }));
    expect(screen.queryByRole("button", { name: "复制回环地址" })).toBeNull();
    await act(async () => held());
    expect(writeText).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    timer.mockClear();
    fireEvent.click(button("查看 web-1 详情"));
    await screen.findByRole("button", { name: "复制回环地址" });
    // StrictMode 首次挂载的定时器已随清理取消，触发仍在使用的最后一次注册。
    const expire = [...timer.mock.calls]
      .reverse()
      .find(([, delay]) => typeof delay === "number" && delay > 50_000)?.[0];
    expect(expire).toBeTypeOf("function");
    act(() => {
      if (typeof expire === "function") expire();
    });
    expect(screen.queryByRole("button", { name: "复制回环地址" })).toBeNull();
    expect(call.mock.calls.map(([command]) => command)).toEqual([
      "docker_containers",
      "docker_container_stats",
      "docker_container_logs",
      "docker_container_stats",
      "docker_container_stats",
    ]);
  } finally {
    visible.mockRestore();
    timer.mockRestore();
    if (oldClipboard) Object.defineProperty(navigator, "clipboard", oldClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
