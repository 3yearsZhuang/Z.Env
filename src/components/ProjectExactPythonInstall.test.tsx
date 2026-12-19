// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import fixture from "../../fixtures/project-environment/python-project-v1.json";
import { allModules, Modules } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import { usePythonProjectEnvironment } from "../lib/useProjectEnvironment";
import ProjectsView from "./ProjectsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("../lib/useProjectEnvironment", () => ({
  useProjectEnvironment: vi.fn(),
  usePythonProjectEnvironment: vi.fn(),
}));
vi.mock("./TomlEditor", () => ({ default: () => null }));
vi.mock("./PresetLibrary", () => ({ default: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("offers one exact missing declaration in the existing install review, without signing on open or allowing a retired submit", async () => {
  Element.prototype.scrollIntoView = vi.fn();
  const directory = fixture.projectDirectory;
  const configuration = directory + "/mise.toml";
  const version = "3.12.12";
  const config = '[tools]\npython = "3.12.12"\n';
  const catalog = {
    schemaVersion: 1 as const,
    platform: "macos" as const,
    revision: 1,
    firstRun: false,
    enabled: allModules,
    modules: [],
  };
  const report = {
    ...structuredClone(fixture),
    observedAt: Date.now(),
    declarations: [{ ...fixture.declarations[0], requirement: version }],
    virtualEnvironment: { state: "absent" },
    selection: { ...fixture.selection, requirement: version },
    candidates: [{ ...fixture.candidates[0], requirementMatch: "unknown" }],
  };
  const state = {
    report,
    snapshotId: report.snapshotRequestId,
    snapshotObservedAt: Date.now(),
    loading: false,
    cancelling: false,
    error: null,
    stale: false,
    probe: vi.fn(),
    refresh: vi.fn(),
    cancel: vi.fn(),
  };
  vi.mocked(usePythonProjectEnvironment).mockReturnValue(
    state as ReturnType<typeof usePythonProjectEnvironment>,
  );
  let signed = 0;
  let dispatched = 0;
  let resume!: () => void;
  const monotonic = performance.now.bind(performance);
  let elapsed = 0;
  vi.spyOn(performance, "now").mockImplementation(() => monotonic() + elapsed);
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "discover_projects") return [];
    if (command === "read_project_config")
      return { path: configuration, content: config, original: config };
    if (command === "project_readiness")
      return demoReadiness(
        { path: directory, tools: ["python"], hasMiseToml: true },
        { python: version },
        allModules,
      );
    if (command === "operation_plan_v2") {
      signed++;
      expect(args).toEqual({
        request: {
          schemaVersion: 2,
          subject: { kind: "tool", toolId: "python" },
          request: {
            snapshotRequestId: state.snapshotId,
            intent: { action: "install", providerId: "mise", packageId: "python", version },
          },
        },
      });
      return {
        schemaVersion: 2,
        subject: { kind: "tool", toolId: "python" },
        plan: {
          schemaVersion: 1,
          toolId: "python",
          planId: "signed-python",
          createdAt: Date.now(),
          expiresAt: Date.now() + 120_000,
          snapshotGeneration: "1",
          snapshotRequestId: state.snapshotId,
          action: "install",
          target: {
            providerPackage: {
              providerId: "mise",
              packageId: "python",
              kind: "runtime",
              platform: "macos",
            },
            installationId: null,
            locator: null,
          },
          capability: { canPreview: true, canExecute: true, reason: null },
          versionPromise: version,
          configuration: { path: configuration, exists: false },
          configurationChange: "不改写项目配置",
          permission: "不提权",
          rollback: "不覆盖既有实例",
          steps: [
            {
              kind: "command",
              title: "安装同一精确版本",
              program: "/fixture/mise",
              argv: [
                "--no-config",
                "--no-env",
                "--no-hooks",
                "install",
                "core:python@" + (signed === 1 ? "3.12.11" : version),
              ],
              cwd: directory,
              environmentKeys: [],
            },
          ],
        },
        stepGraph: [{ stepId: "signed-python-step-0", stepIndex: 0, dependsOn: [] }],
      };
    }
    if (command === "operation_execute") {
      dispatched++;
      if (dispatched === 1) throw new Error("fixture transport");
      await new Promise<void>((resolve) => {
        resume = resolve;
      });
      elapsed += 120_001;
      return {
        schemaVersion: 1,
        toolId: "python",
        id: "signed-python",
        action: "install",
        status: "completed",
        outcome: "installed",
        steps: ["preflight", "command", "refresh", "verify"].map((kind) => ({
          kind,
          status: "completed",
        })),
      };
    }
    if (command === "operation_cancel") return;
    throw new Error("Unexpected fixture command: " + command);
  });
  const request = { path: directory };
  const page = (active: boolean) => (
    <Modules.Provider value={{ enabled: allModules, catalog }}>
      <ProjectsView active={active} openRequest={request} />
    </Modules.Provider>
  );
  const view = render(page(true));
  fireEvent.click(await screen.findByRole("button", { name: "核对 Python" }));
  await screen.findByRole("button", { name: "预览 Python 安装计划" });
  expect(screen.queryByRole("button", { name: /使用已声明的 Python/ })).toBeNull();
  state.report = {
    ...report,
    candidates: [],
    selection: { ...report.selection, requirement: "3.100.0" },
    declarations: [{ ...report.declarations[0], requirement: "3.100.0" }],
  };
  view.rerender(page(true));
  expect(screen.queryByRole("button", { name: /使用已声明的 Python/ })).toBeNull();
  state.report = { ...report, candidates: [] };
  view.rerender(page(true));
  const shortcut = await screen.findByRole("button", {
    name: "使用已声明的 Python 3.12.12 预览安装",
  });
  const clickHandler = (element: HTMLElement) => {
    const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"))!;
    return (Reflect.get(element, key) as { onClick: () => void }).onClick;
  };
  const openLegacy = clickHandler(screen.getByRole("button", { name: "预览 Python 安装计划" }));
  const openExact = clickHandler(shortcut);
  act(() => {
    openLegacy();
    openExact();
  });
  const legacy = within(await screen.findByRole("dialog"));
  const oldLegacyPreview = clickHandler(legacy.getByRole("button", { name: "生成预览" }));
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => {
    openExact();
    openLegacy();
    oldLegacyPreview();
  });
  const dialog = within(await screen.findByRole("dialog"));
  expect((dialog.getByRole("textbox", { name: "Python 精确版本" }) as HTMLInputElement).value).toBe(
    version,
  );
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(signed).toBe(0);
  expect(dispatched).toBe(0);
  fireEvent.click(dialog.getByRole("button", { name: "生成预览" }));
  await dialog.findByText(/计划与当前请求不匹配/);
  expect(dialog.queryByRole("button", { name: "执行安装" })).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "生成预览" }));
  const execute = await dialog.findByRole("button", { name: "执行安装" });
  expect([signed, dispatched]).toEqual([2, 0]);
  const key = Object.keys(execute).find((name) => name.startsWith("__reactProps$"))!;
  const old = (Reflect.get(execute, key) as { onClick: () => void }).onClick;
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(shortcut);
  await screen.findByRole("dialog");
  act(() => old());
  expect([signed, dispatched]).toEqual([2, 0]);
  fireEvent.click(screen.getByRole("button", { name: "生成预览" }));
  fireEvent.click(await screen.findByRole("button", { name: "执行安装" }));
  await screen.findByText(/安装结果未知/);
  expect(state.refresh).not.toHaveBeenCalled();
  const oldReadback = clickHandler(screen.getByRole("button", { name: "重新核对项目解释器" }));
  act(() => openExact());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: /使用已声明的 Python/ })).toBeNull();
  act(() => oldReadback());
  expect(state.refresh).toHaveBeenCalledTimes(1);
  state.snapshotId = "after-unknown";
  state.report = {
    ...report,
    snapshotRequestId: state.snapshotId,
    candidates: [],
    observedAt: Date.now(),
  };
  view.rerender(page(true));
  fireEvent.click(await screen.findByRole("button", { name: /使用已声明的 Python/ }));
  await screen.findByRole("dialog");
  act(() => oldReadback());
  fireEvent.click(screen.getByRole("button", { name: "生成预览" }));
  fireEvent.click(await screen.findByRole("button", { name: "执行安装" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(/Python 安装已在后台执行/)).toBeTruthy();
  let cancelPick!: () => void;
  vi.mocked(open).mockReturnValueOnce(
    new Promise((resolve) => {
      cancelPick = () => resolve(null);
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: /^(选择文件夹|切换项目)$/ }));
  expect(screen.getByRole("button", { name: "选择中…" })).toBeTruthy();
  await act(async () => cancelPick());
  expect(screen.getByText(/Python 安装已在后台执行/)).toBeTruthy();
  await act(async () => resume());
  await screen.findByText(/安装来源已核验 Python 3.12.12/);
  expect(screen.queryByText(/已核对的实例中没有匹配项/)).toBeNull();
  expect(screen.queryByRole("button", { name: /使用已声明的 Python/ })).toBeNull();
  expect(screen.getByText(/项目核对不能确认终端或 IDE/)).toBeTruthy();
  expect(state.refresh).toHaveBeenCalledTimes(1);
  const readback = clickHandler(screen.getByRole("button", { name: "重新核对项目解释器" }));
  act(() => {
    readback();
    readback();
  });
  expect(state.refresh).toHaveBeenCalledTimes(2);
  state.report = { ...state.report, observedAt: Date.now() };
  view.rerender(page(true));
  expect(screen.queryByRole("button", { name: /使用已声明的 Python/ })).toBeNull();
  state.snapshotId = "after-verified";
  state.report = { ...report, snapshotRequestId: state.snapshotId, candidates: [] };
  view.rerender(page(true));
  const freshShortcut = clickHandler(
    await screen.findByRole("button", {
      name: "使用已声明的 Python 3.12.12 预览安装",
    }),
  );
  const refresh = clickHandler(screen.getByRole("button", { name: "刷新来源与声明" }));
  act(() => {
    refresh();
    freshShortcut();
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: /使用已声明的 Python/ })).toBeNull();
  expect(state.refresh).toHaveBeenCalledTimes(3);
  view.rerender(page(false));
  act(() => readback());
  expect(state.refresh).toHaveBeenCalledTimes(3);
  expect([signed, dispatched]).toEqual([4, 2]);
});
