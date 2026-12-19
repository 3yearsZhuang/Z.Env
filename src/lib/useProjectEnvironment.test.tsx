// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fixture from "../../fixtures/project-environment/contract-v1.json";
import { projectEnvironment, type ProjectEnvironment } from "../api/projectEnvironment";
import { inventoryCancel } from "../api/inventoryQuery";
import { useInventory } from "./useInventory";
import { useProjectEnvironment, usePythonProjectEnvironment } from "./useProjectEnvironment";
import { pythonProject, type PythonProjectEnvironment } from "../api/pythonProject";
import pythonFixture from "../../fixtures/project-environment/python-project-v1.json";
vi.mock("../api/pythonProject", () => ({ pythonProject: vi.fn() }));
vi.mock("./useInventory", () => ({ useInventory: vi.fn() }));
vi.mock("../api/inventoryQuery", () => ({ inventoryCancel: vi.fn() }));
vi.mock("../api/projectEnvironment", () => ({ projectEnvironment: vi.fn() }));
const scan = {
  snapshot: { requestId: "inventory-contract" },
  ready: true,
  loading: false,
  cancelling: false,
  error: null,
  refresh: vi.fn(),
  cancel: vi.fn(),
};
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function response(requestId: string, configurationPath = "/a/mise.toml"): ProjectEnvironment {
  return {
    ...fixture.report,
    requestId,
    configurationPath,
    projectDirectory: configurationPath.slice(0, configurationPath.lastIndexOf("/")),
  } as ProjectEnvironment;
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(useInventory).mockReturnValue(scan as unknown as ReturnType<typeof useInventory>);
  vi.mocked(inventoryCancel).mockResolvedValue(true);
  vi.mocked(projectEnvironment).mockImplementation(async (r) => response(r.requestId, r.path));
});
afterEach(cleanup);
it.each([{ projectDirectory: "/b" }, { configurationPath: "/a/.mise.toml" }])(
  "拒绝同请求下返回其他 Node 目标 %o",
  async (mismatch) => {
    vi.mocked(projectEnvironment).mockImplementationOnce(async (r) => ({
      ...response(r.requestId),
      ...mismatch,
    }));
    const { result } = renderHook(() => useProjectEnvironment("/a/mise.toml", true));
    await waitFor(() => expect(result.current.error).toContain("当前项目不一致"));
    expect(result.current.report).toBeNull();
    expect(result.current.stale).toBe(true);
  },
);
it("元数据读取不执行上下文探测，显式探测保持独立请求身份", async () => {
  const { result } = renderHook(() => useProjectEnvironment("/a/mise.toml", true));
  await waitFor(() => expect(result.current.stale).toBe(false));
  expect(projectEnvironment).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: "/a/mise.toml", probe: false }),
  );
  await act(() => result.current.probe());
  expect(projectEnvironment).toHaveBeenLastCalledWith(expect.objectContaining({ probe: true }));
  expect(result.current.report?.applicationPath.requirementMatch).toBe("mismatch");
});
it("切换项目后丢弃迟到成功，等待原读取退出再查询新项目", async () => {
  const old = pending<ProjectEnvironment>();
  vi.mocked(projectEnvironment).mockReturnValueOnce(old.promise);
  const { result, rerender } = renderHook(({ path }) => useProjectEnvironment(path, true), {
    initialProps: { path: "/a/mise.toml" },
  });
  const id = vi.mocked(projectEnvironment).mock.calls[0][0].requestId;
  rerender({ path: "/b/mise.toml" });
  expect(inventoryCancel).toHaveBeenCalledWith(id);
  expect(projectEnvironment).toHaveBeenCalledTimes(1);
  expect(result.current.stale).toBe(true);
  await act(async () => old.resolve(response(id)));
  await waitFor(() => expect(projectEnvironment).toHaveBeenCalledTimes(2));
  expect(projectEnvironment).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: "/b/mise.toml" }),
  );
  await waitFor(() => expect(result.current.stale).toBe(false));
  expect(result.current.report?.requestId).not.toBe(id);
});
it("取消被接受后迟到成功不能恢复旧结果的有效状态", async () => {
  const { result } = renderHook(() => useProjectEnvironment("/a/mise.toml", true));
  await waitFor(() => expect(result.current.stale).toBe(false));
  const oldReport = result.current.report;
  const probe = pending<ProjectEnvironment>();
  vi.mocked(projectEnvironment).mockReturnValueOnce(probe.promise);
  let work!: Promise<void>;
  act(() => {
    work = result.current.probe();
  });
  const id =
    vi.mocked(projectEnvironment).mock.calls[vi.mocked(projectEnvironment).mock.calls.length - 1][0]
      .requestId;
  await act(() => result.current.cancel());
  expect(result.current.cancelling).toBe(true);
  await act(async () => {
    probe.resolve(response(id));
    await work;
  });
  expect(result.current.error).toContain("已取消");
  expect(result.current.stale).toBe(true);
  expect(result.current.report).toBe(oldReport);
});
it("拒绝取消恢复取消入口，原成功回复可清除临时错误", async () => {
  const probe = pending<ProjectEnvironment>();
  vi.mocked(projectEnvironment).mockReturnValueOnce(probe.promise);
  vi.mocked(inventoryCancel).mockResolvedValue(false);
  const { result } = renderHook(() => useProjectEnvironment("/a/mise.toml", true));
  const id = vi.mocked(projectEnvironment).mock.calls[0][0].requestId;
  await act(() => result.current.cancel());
  expect(result.current.cancelling).toBe(false);
  expect(result.current.loading).toBe(true);
  expect(result.current.error).toContain("未被接受");
  await act(async () => probe.resolve(response(id)));
  expect(result.current.error).toBeNull();
  expect(result.current.stale).toBe(false);
});
it("身份不符和清单刷新均撤销旧结果的有效状态", async () => {
  const { result, rerender } = renderHook(
    ({ active }) => useProjectEnvironment("/a/mise.toml", active),
    {
      initialProps: { active: true },
    },
  );
  await waitFor(() => expect(result.current.stale).toBe(false));
  vi.mocked(projectEnvironment).mockResolvedValueOnce(response("wrong"));
  await act(() => result.current.probe());
  expect(result.current.error).toContain("身份不一致");
  expect(result.current.stale).toBe(true);
  rerender({ active: false });
  expect(result.current.stale).toBe(true);
});

function setupPython() {
  const report = structuredClone(pythonFixture) as PythonProjectEnvironment;
  report.virtualEnvironment = {
    state: "linked",
    baseExecutable: "/fixture/bin/python",
    providerId: "mise",
    version: "3.13.15",
    requirementMatch: "satisfied",
  };
  const snapshot = {
    requestId: report.snapshotRequestId,
    providers: [
      {
        providerId: "mise",
        status: "ok",
        stale: false,
        error: null,
        coverage: { complete: true, truncated: false, toolIds: ["python"] },
      },
    ],
    installations: report.candidates.map(({ installationId, providerId, locator, version }) => ({
      installationId,
      toolId: "python",
      providerPackage: { providerId },
      locator,
      version,
      health: "healthy",
      stale: false,
      canonicalExecutablePath: providerId === "mise" ? "/fixture/bin/python" : null,
    })),
  };
  const data = { ...scan, snapshot };
  vi.mocked(useInventory).mockReturnValue(data as unknown as ReturnType<typeof useInventory>);
  vi.mocked(pythonProject).mockImplementation(async (r) => ({ ...report, requestId: r.requestId }));
  return { data, report };
}
it("等清单就绪后只发送 Python 目录和两项请求身份", async () => {
  const { data } = setupPython();
  data.ready = false;
  const { result, rerender } = renderHook(() =>
    usePythonProjectEnvironment("/fixture/project", true),
  );
  expect(pythonProject).not.toHaveBeenCalled();
  data.ready = true;
  rerender();
  await waitFor(() => expect(result.current.stale).toBe(false));
  expect(useInventory).toHaveBeenCalledWith(true, "python");
  expect(pythonProject).toHaveBeenCalledExactlyOnceWith({
    path: "/fixture/project",
    requestId: expect.any(String),
    snapshotRequestId: pythonFixture.snapshotRequestId,
  });
  expect(result.current.report?.virtualEnvironment?.state).toBe("linked");
});
it.each(["项目目录", "重复候选", "缺少候选", "清单过期", "基础解释器", "来源截断", "重复清单"])(
  "拒绝 Python %s 异常的核对报告",
  async (reason) => {
    const {
      data: { snapshot },
      report,
    } = setupPython();
    if (reason === "项目目录") report.projectDirectory = "/other";
    if (reason === "重复候选") report.candidates.push(report.candidates[0]);
    if (reason === "缺少候选") report.candidates.pop();
    if (reason === "清单过期") snapshot.installations[0].stale = true;
    if (reason === "基础解释器") snapshot.installations[0].canonicalExecutablePath = "/different";
    if (reason === "来源截断") snapshot.providers[0].coverage.truncated = true;
    if (reason === "重复清单") snapshot.installations.push(snapshot.installations[0]);
    const { result } = renderHook(() => usePythonProjectEnvironment("/fixture/project", true));
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.stale).toBe(true);
    expect(result.current.report).toBeNull();
  },
);
