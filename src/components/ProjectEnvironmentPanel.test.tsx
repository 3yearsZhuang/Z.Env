// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../fixtures/project-environment/contract-v1.json";
import pythonFixture from "../../fixtures/project-environment/python-project-v1.json";
import { useProjectEnvironment, usePythonProjectEnvironment } from "../lib/useProjectEnvironment";
import ProjectEnvironmentPanel from "./ProjectEnvironmentPanel";
vi.mock("../lib/useProjectEnvironment", () => ({
  useProjectEnvironment: vi.fn(),
  usePythonProjectEnvironment: vi.fn(),
}));
vi.mock("./OperationPlanDialog", () => ({
  default: (props: {
    initialAction: string;
    initialBinding?: { scope: string; projectPath: string };
    onClose: () => void;
    onFinished: () => void;
  }) => (
    <div role="dialog">
      <p>
        {props.initialAction} · {props.initialBinding?.scope} · {props.initialBinding?.projectPath}
      </p>
      <button onClick={props.onFinished}>完成模拟操作</button>
      <button onClick={props.onClose}>关闭</button>
    </div>
  ),
}));
const props = {
  path: "/fixture/project",
  dirty: false,
  busy: false,
  refreshKey: 0,
  onChanged: vi.fn(),
};
function state() {
  return {
    report: structuredClone(fixture.report),
    snapshotId: "inventory-contract",
    snapshotObservedAt: Date.now(),
    loading: false,
    cancelling: false,
    error: null,
    stale: false,
    probe: vi.fn(),
    refresh: vi.fn(),
    cancel: vi.fn(),
  };
}
let current: ReturnType<typeof state>;
beforeEach(() => {
  vi.resetAllMocks();
  current = state();
  vi.mocked(useProjectEnvironment).mockImplementation(
    () => current as ReturnType<typeof useProjectEnvironment>,
  );
});
afterEach(cleanup);
it("匹配候选不会遮盖应用 PATH 不匹配，终端始终保留独立未知状态", () => {
  render(<ProjectEnvironmentPanel {...props} />);
  expect(
    within(screen.getByRole("region", { name: "应用继承 PATH" })).getByText(
      "版本不匹配，不能确认环境满足",
    ),
  ).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "项目受控上下文" })).getByText(/22.1.0 · 满足声明/),
  ).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "用户终端与 IDE" })).getByText("实际解析未知"),
  ).toBeTruthy();
  expect(current.probe).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "验证受控上下文" }));
  expect(current.probe).toHaveBeenCalledOnce();
});
it("项目绑定复用计划弹窗并预选项目作用域，完成后刷新及使编辑内容失效", async () => {
  render(<ProjectEnvironmentPanel {...props} />);
  fireEvent.click(screen.getAllByRole("button", { name: "预览绑定此实例到项目" })[0]);
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("bind · project · /fixture/project");
  fireEvent.click(within(dialog).getByRole("button", { name: "完成模拟操作" }));
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(current.refresh).toHaveBeenCalledOnce();
});
it("普通 Node 操作完成后保留弹窗中的结果直到用户关闭", async () => {
  const view = render(<ProjectEnvironmentPanel {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "预览 Node 安装计划" }));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "完成模拟操作" }));
  view.rerender(<ProjectEnvironmentPanel {...props} needsReload />);
  expect(dialog.isConnected).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("旧结果不能显示当前成功，也不能用于发起操作计划", () => {
  current.stale = true;
  render(<ProjectEnvironmentPanel {...props} />);
  expect(screen.queryByText(/已核对 22/)).toBeNull();
  expect(screen.getAllByText("上次结果 · 待重新核对")).toHaveLength(3);
  expect(
    (screen.getAllByRole("button", { name: "预览绑定此实例到项目" })[0] as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "预览 Node 安装计划" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
it("草稿禁止绑定，来源不完整不能显示确定缺失", () => {
  current.report.candidates = [];
  current.report.inventoryComplete = false;
  render(<ProjectEnvironmentPanel {...props} dirty />);
  expect(screen.getByText(/不能据此断言没有安装/)).toBeTruthy();
  expect(screen.getByText(/草稿尚未保存/)).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "预览 Node 安装计划" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

const pythonProps = {
  ...props,
  path: "/fixture/project/mise.toml",
  preferredTool: "python" as const,
};
function pythonState() {
  const python = {
    ...state(),
    snapshotId: pythonFixture.snapshotRequestId,
    report: {
      ...structuredClone(pythonFixture),
      virtualEnvironment: {
        state: "linked",
        providerId: "mise",
        version: "3.13.15",
        baseExecutable: "/fixture/bin/python",
        requirementMatch: "satisfied",
      },
    },
  } as ReturnType<typeof usePythonProjectEnvironment>;
  vi.mocked(usePythonProjectEnvironment).mockReturnValue(python);
  return python;
}
it("从 Node 切换至 Python 核对当前项目，只有匹配的 mise 实例能预览绑定", async () => {
  const python = pythonState();
  render(<ProjectEnvironmentPanel {...pythonProps} preferredTool="node" />);
  expect(usePythonProjectEnvironment).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Python" }));
  expect(usePythonProjectEnvironment).toHaveBeenCalledWith("/fixture/project", true, 0);
  expect(screen.queryByRole("button", { name: "验证受控上下文" })).toBeNull();
  const env = screen.getByRole("region", { name: "Python 虚拟环境" });
  expect(within(env).getByText("符合项目要求")).toBeTruthy();
  expect(within(env).getByText("/fixture/bin/python")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "预览项目绑定" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain("bind · project · /fixture/project/mise.toml");
  fireEvent.click(within(dialog).getByRole("button", { name: "完成模拟操作" }));
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(python.refresh).toHaveBeenCalledOnce();
  expect(current.refresh).not.toHaveBeenCalled();
});
it("Python 项目绑定在关闭弹窗后完成，仍使原编辑器失效并刷新清单", async () => {
  const python = pythonState();
  render(<ProjectEnvironmentPanel {...pythonProps} />);
  fireEvent.click(screen.getByRole("button", { name: "预览项目绑定" }));
  const finish = await screen.findByRole("button", { name: "完成模拟操作" });
  const key = Object.keys(finish).find((k) => k.startsWith("__reactProps$"))!;
  const onFinished = (Reflect.get(finish, key) as { onClick: () => void }).onClick;
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => onFinished());
  expect(props.onChanged).toHaveBeenCalledOnce();
  expect(python.refresh).toHaveBeenCalledOnce();
});
it("Python 安装仅刷新清单，不使项目编辑器失效", async () => {
  const python = pythonState();
  render(<ProjectEnvironmentPanel {...pythonProps} />);
  fireEvent.click(screen.getByRole("button", { name: "预览 Python 安装计划" }));
  fireEvent.click(await screen.findByRole("button", { name: "完成模拟操作" }));
  expect(python.refresh).toHaveBeenCalledOnce();
  expect(props.onChanged).not.toHaveBeenCalled();
});
it.each(["dirty", "needsReload", "busy"] as const)(
  "Python 项目处于 %s 时不允许发起计划",
  (flag) => {
    pythonState();
    render(<ProjectEnvironmentPanel {...pythonProps} {...{ [flag]: true }} />);
    for (const name of ["预览项目绑定", "预览 Python 安装计划"])
      expect(screen.getByRole("button", { name })).toHaveProperty("disabled", true);
  },
);
it("Python 核对失效时隐藏旧的匹配结论和绑定入口", () => {
  const python = pythonState();
  python.stale = true;
  render(<ProjectEnvironmentPanel {...pythonProps} />);
  expect(screen.getByText(/上次结果已失效/)).toBeTruthy();
  expect(screen.queryByText(/符合项目要求/)).toBeNull();
  expect(screen.queryByRole("button", { name: "预览项目绑定" })).toBeNull();
});
it("虚拟环境失效与项目声明冲突分别提示，冲突时不提供绑定", () => {
  const { report } = pythonState();
  report!.requirementState = "conflict";
  report!.virtualEnvironment = { state: "broken", reason: "基础解释器已缺失" };
  render(<ProjectEnvironmentPanel {...pythonProps} />);
  expect(screen.getByText("声明互相冲突")).toBeTruthy();
  expect(screen.getByText("基础解释器已缺失")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "预览项目绑定" })).toBeNull();
  expect(screen.getByRole("button", { name: "预览 Python 安装计划" })).toHaveProperty(
    "disabled",
    true,
  );
});
