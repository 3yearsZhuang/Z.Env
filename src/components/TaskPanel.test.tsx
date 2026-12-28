// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { operationCancel, operationList, type Operation } from "../api";
import TaskPanel from "./TaskPanel";

vi.mock("../api", () => ({
  operationCancel: vi.fn(),
  operationList: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const running: Operation = {
  id: "install-node",
  label: "安装 node",
  status: "running",
  lines: ["正在下载 node"],
  cancelRequested: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.mocked(operationList).mockResolvedValue([running]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const trigger = () => screen.getByRole("button", { name: "最近任务" });
async function openPanel() {
  await act(async () => {
    render(<TaskPanel />);
  });
  fireEvent.click(trigger());
}
describe("悬浮任务入口", () => {
  it("空列表也能主动打开，读取完成前不误报为空，不捏造任务", async () => {
    let resolve!: (value: Operation[]) => void;
    vi.mocked(operationList).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(<TaskPanel />);
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("region", { name: "任务列表" })).toBeNull();
    fireEvent.click(trigger());
    const modal = screen.getByRole("dialog", { name: "最近任务" });
    expect(modal.textContent).toContain("正在读取任务");
    expect(modal.textContent).not.toContain("暂无任务");
    await act(async () => resolve([]));
    expect(modal.textContent).toContain("暂无任务");
    expect(modal.querySelector("section")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "关闭最近任务" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(operationCancel).not.toHaveBeenCalled();
  });
  it("恢复运行中的任务只提示数量，不自动展开；手动打开后能读到原日志", async () => {
    vi.mocked(operationList).mockResolvedValueOnce([]);
    await act(async () => {
      render(<TaskPanel />);
    });
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(trigger().title).toContain("1 项进行中");
    expect(trigger().textContent).toBe("1");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("正在下载 node")).toBeNull();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("查看输出 · 1 行"));
    expect(screen.getByLabelText("安装 node的任务输出").textContent).toContain("正在下载 node");
    expect(operationCancel).not.toHaveBeenCalled();
  });
  it("首轮断联时显示重试而非假空列表，恢复后不自动展开", async () => {
    vi.mocked(operationList).mockRejectedValueOnce("离线");
    await openPanel();
    expect(screen.getByRole("status").textContent).toContain("连接中断");
    expect(screen.queryByText("暂无任务")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "关闭最近任务" }));
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(trigger().title).toContain("1 项进行中");
  });
});
describe("全局任务反馈", () => {
  it("取消立即禁用，旧轮询结果不会允许重复取消，终态由后端确认", async () => {
    let finish!: () => void;
    vi.mocked(operationCancel).mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await openPanel();
    const button = screen.getByRole("button", { name: "取消任务：安装 node" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(operationCancel).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect((button as HTMLButtonElement).disabled).toBe(true);
    vi.mocked(operationList).mockResolvedValue([{ ...running, status: "cancelled" }]);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByRole("button", { name: "取消任务：安装 node" })).toBeNull();
    expect(screen.getByText("已取消")).toBeTruthy();
  });

  it("终态已经确认且任务已移除时，迟到的取消拒绝不会恢复未知提示", async () => {
    let reject!: () => void;
    vi.mocked(operationCancel).mockReturnValueOnce(
      new Promise<void>((_, fail) => {
        reject = () => fail(new Error("late response"));
      }),
    );
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "取消任务：安装 node" }));
    vi.mocked(operationList).mockResolvedValueOnce([{ ...running, status: "cancelled" }]);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText("已取消")).toBeTruthy();
    vi.mocked(operationList).mockResolvedValue([]);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    await act(async () => reject());
    expect(screen.queryByText(/有取消请求未收到确认/)).toBeNull();
    expect(operationCancel).toHaveBeenCalledExactlyOnceWith(running.id);
  });

  it("取消答复未知时只重读同一任务，收起再打开也不重发", async () => {
    const other = { ...running, id: "other-job", label: "另一任务" };
    vi.mocked(operationList).mockResolvedValue([running, other]);
    vi.mocked(operationCancel).mockRejectedValueOnce("PRIVATE transport error");
    await openPanel();
    const cancelButton = () => screen.getByRole("button", { name: "取消任务：安装 node" });
    const first = cancelButton();
    const prop = Object.keys(first).find((key) => key.startsWith("__reactProps$"))!;
    const stale = (Reflect.get(first, prop) as { onClick: () => void }).onClick;
    await act(async () => fireEvent.click(first));
    expect(cancelButton()).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "取消任务：另一任务" })).toHaveProperty(
      "disabled",
      false,
    );
    expect(screen.getByRole("dialog").textContent).not.toContain("PRIVATE");
    fireEvent.click(screen.getByRole("button", { name: "关闭最近任务" }));
    fireEvent.click(trigger());
    expect(cancelButton()).toHaveProperty("disabled", true);
    act(() => stale());
    expect(operationCancel).toHaveBeenCalledExactlyOnceWith(running.id);

    const refresh = () => fireEvent.click(screen.getByRole("button", { name: "重新读取任务状态" }));
    vi.mocked(operationList).mockResolvedValueOnce([other]);
    await act(async () => refresh());
    expect(screen.getByText(/有取消请求未收到确认/)).toBeTruthy();
    await act(async () => refresh());
    expect(cancelButton()).toHaveProperty("disabled", true);
    vi.mocked(operationList).mockResolvedValueOnce([{ ...running, status: "completed" }, other]);
    await act(async () => refresh());
    expect(screen.getByText("已完成")).toBeTruthy();
    expect(screen.queryByText(/有取消请求未收到确认/)).toBeNull();
    expect(operationList).toHaveBeenCalledTimes(4);
    expect(operationCancel).toHaveBeenCalledTimes(1);
  });

  it("轮询失败保留最近任务并说明数据过期，连接恢复后移除提示", async () => {
    await openPanel();
    vi.mocked(operationList).mockRejectedValueOnce("离线");
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole("status").textContent).toContain("上次获取的结果");
    expect(screen.getByRole("region", { name: "安装 node" })).toBeTruthy();
    const cancel = screen.getByRole("button", { name: "取消任务：安装 node" });
    expect(cancel).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toContain("连接中断");
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByRole("status")).toBeNull();
    expect(cancel).toHaveProperty("disabled", false);
  });

  it("隐藏时暂停轮询，恢复时立即读取，Esc 收起后焦点回到悬浮按钮", async () => {
    const hidden = vi.spyOn(document, "hidden", "get");
    try {
      await openPanel();
      hidden.mockReturnValue(true);
      fireEvent(document, new Event("visibilitychange"));
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(operationList).toHaveBeenCalledTimes(1);
      hidden.mockReturnValue(false);
      await act(async () => fireEvent(document, new Event("visibilitychange")));
      expect(operationList).toHaveBeenCalledTimes(2);
      const list = screen.getByRole("region", { name: "任务列表" });
      fireEvent.keyDown(list, { key: "Escape" });
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(trigger());
    } finally {
      hidden.mockRestore();
    }
  });
});

describe("重启后的步骤记录", () => {
  it("独立显示补偿完成与外部修改冲突，不把补偿结果当作原任务成功", async () => {
    vi.mocked(operationList).mockResolvedValue([
      {
        ...running,
        id: "bind-cancelled",
        label: "Node 绑定",
        status: "cancelled",
        compensation: "completed",
        steps: [{ kind: "compensate", status: "completed" }],
      },
      {
        ...running,
        id: "bind-conflict",
        label: "Node 绑定冲突",
        status: "partial",
        compensation: "conflict",
        steps: [{ kind: "compensate", status: "failed" }],
      },
    ]);
    await act(async () => {
      render(<TaskPanel />);
    });
    fireEvent.click(trigger());
    expect(screen.getByText("本次补偿已完成，请刷新确认原来源状态。")).toBeTruthy();
    expect(screen.getByText(/补偿遇到外部修改，未覆盖冲突内容/)).toBeTruthy();
    expect(screen.getByText("补偿本次变更 · 已完成")).toBeTruthy();
    expect(screen.getByText("补偿本次变更 · 未完成")).toBeTruthy();
    expect(screen.queryByText("已完成")).toBeNull();
  });
  it("中断任务明确未重放，展示完成和跳过的步骤且不能取消", async () => {
    vi.mocked(operationList).mockResolvedValue([
      {
        ...running,
        status: "interrupted",
        steps: [
          { kind: "command", status: "completed" },
          { kind: "verify", status: "skipped" },
        ],
      },
    ]);
    await act(async () => {
      render(<TaskPanel />);
    });
    fireEvent.click(trigger());
    expect(screen.getByText("已中断，未重放")).toBeTruthy();
    expect(screen.getByRole("list", { name: "安装 node的执行步骤" }).textContent).toContain(
      "执行变更 · 已完成",
    );
    expect(screen.getByText("确认结果 · 已跳过")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /取消任务/ })).toBeNull();
  });
});
