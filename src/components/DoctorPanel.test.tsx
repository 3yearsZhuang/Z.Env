// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { doctorFix, doctorRun, type DoctorCheck } from "../api";
import DoctorPanel from "./DoctorPanel";
import { allModules, Modules } from "../lib/modules";

vi.mock("../api", () => ({
  doctorRun: vi.fn(),
  doctorFix: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

const checks: DoctorCheck[] = [
  {
    id: "mise",
    title: "mise 可用",
    level: "ok",
    detail: "mise 2024.1.1",
    hint: "",
    fixable: false,
  },
  {
    id: "path",
    title: "PATH 重复目录",
    level: "warn",
    detail: "发现 2 个重复目录",
    hint: "移除重复项",
    fixable: true,
  },
  {
    id: "shell",
    title: "shell 未接入",
    level: "fail",
    detail: "未在 ~/.zshrc 中找到 mise activate",
    hint: "手动执行 mise activate",
    fixable: false,
  },
];

const skipped: DoctorCheck = {
  id: "container-runtime",
  title: "容器运行时",
  level: "skipped",
  detail: "容器管理已停用，未检查引擎和上下文。",
  hint: "",
  fixable: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(doctorRun).mockResolvedValue(checks);
  vi.mocked(doctorFix).mockResolvedValue("已修复 PATH 重复");
});

afterEach(cleanup);

describe("DoctorPanel", () => {
  it("挂载即巡检，按等级显示总览 chips", async () => {
    render(<DoctorPanel />);
    await waitFor(() => expect(doctorRun).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("mise 可用 · 正常")).toBeTruthy();
    expect(screen.getByText("PATH 重复目录 · 注意")).toBeTruthy();
    expect(screen.getByText("shell 未接入 · 异常")).toBeTruthy();
  });

  it("全部正常时给出结论，不列异常项", async () => {
    vi.mocked(doctorRun).mockResolvedValue([checks[0]]);
    render(<DoctorPanel />);
    expect(await screen.findByText(/1 项检查全部正常/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "一键修复" })).toBeNull();
  });

  it("跳过的容器项不算正常、异常或可修复项", async () => {
    vi.mocked(doctorRun).mockResolvedValue([checks[0], { ...skipped, fixable: true }]);
    render(<DoctorPanel />);
    expect(await screen.findByText("容器运行时 · 未采集")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("已检查 1 项，0 项需处理，1 项已跳过");
    expect(screen.queryByText(/全部正常/)).toBeNull();
    expect(screen.queryByRole("button", { name: "一键修复" })).toBeNull();
  });

  it("停用容器后返回体检页，过期的在途结果不能把未采集项报成正常", async () => {
    let finish!: (rows: DoctorCheck[]) => void;
    vi.mocked(doctorRun)
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockResolvedValueOnce([checks[0], skipped])
      .mockResolvedValueOnce([checks[0], { ...skipped, level: "ok", detail: "新上下文" }]);
    const panel = (active: boolean, containers: boolean) => (
      <Modules.Provider value={{ enabled: { ...allModules, containers } }}>
        <DoctorPanel active={active} />
      </Modules.Provider>
    );
    const { rerender } = render(panel(true, true));
    rerender(panel(false, false));
    expect(doctorRun).toHaveBeenCalledTimes(1);
    rerender(panel(true, false));
    finish([{ ...skipped, level: "ok", detail: "旧上下文" }]);
    expect(await screen.findByText("容器运行时 · 未采集")).toBeTruthy();
    expect(screen.queryByText("旧上下文")).toBeNull();
    expect(doctorRun).toHaveBeenCalledTimes(2);
    rerender(panel(true, true));
    expect(await screen.findByText("新上下文")).toBeTruthy();
    expect(doctorRun).toHaveBeenCalledTimes(3);
  });

  it("只给可修复项提供修复入口，修复后重跑并回调", async () => {
    const onFixed = vi.fn();
    render(<DoctorPanel onFixed={onFixed} />);
    await screen.findByText("PATH 重复目录 · 注意");

    const fixButtons = screen.getAllByRole("button", { name: "一键修复" });
    expect(fixButtons).toHaveLength(1);
    fireEvent.click(fixButtons[0]);

    await waitFor(() => expect(doctorFix).toHaveBeenCalledWith("path"));
    expect(onFixed).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("已修复 PATH 重复")).toBeTruthy();
    expect(doctorRun).toHaveBeenCalledTimes(2);
  });

  it("修复失败时保留原列表并说明原因", async () => {
    vi.mocked(doctorFix).mockRejectedValueOnce(new Error("写入被拒绝"));
    render(<DoctorPanel />);
    await screen.findByText("PATH 重复目录 · 注意");
    fireEvent.click(screen.getByRole("button", { name: "一键修复" }));
    expect(await screen.findByText("修复失败：写入被拒绝")).toBeTruthy();
    expect(doctorRun).toHaveBeenCalledTimes(1);
  });

  it("巡检本身失败时不假装正常", async () => {
    vi.mocked(doctorRun).mockRejectedValueOnce(new Error("探针超时"));
    render(<DoctorPanel />);
    expect(await screen.findByText("体检失败：探针超时")).toBeTruthy();
    expect(screen.queryByText(/项检查全部正常/)).toBeNull();
  });
});
