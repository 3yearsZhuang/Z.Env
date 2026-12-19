// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { ProjectCandidate } from "../api/projectEnvironment";
import fixture from "../../fixtures/project-environment/contract-v1.json";
import { allModules, Modules } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import { useProjectEnvironment } from "../lib/useProjectEnvironment";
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
  const directory = fixture.report.projectDirectory;
  const configuration = fixture.report.configurationPath;
  const version = "22.14.0";
  const config = '[tools]\nnode = "22.14.0"\n';
  const catalog = {
    schemaVersion: 1 as const,
    platform: "macos" as const,
    revision: 1,
    firstRun: false,
    enabled: allModules,
    modules: [],
  };
  const report = {
    ...structuredClone(fixture.report),
    observedAt: Date.now(),
    declarations: [{ ...fixture.report.declarations[0], requirement: version }],
    selection: { ...fixture.report.selection, request: version },
    candidates: [
      { ...fixture.report.candidates[0], requirementMatch: "unknown" },
    ] as ProjectCandidate[],
  };
  const refresh = vi.fn(async (_source?: string, accepted?: (id: string) => void) =>
    accepted?.("explicit-install-readback"),
  );
  const state = {
    report,
    snapshotId: report.snapshotRequestId,
    snapshotObservedAt: Date.now(),
    loading: false,
    cancelling: false,
    error: null,
    stale: false,
    probe: vi.fn(),
    refresh,
    cancel: vi.fn(),
  };
  vi.mocked(useProjectEnvironment).mockReturnValue(
    state as ReturnType<typeof useProjectEnvironment>,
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
        { path: directory, tools: ["node"], hasMiseToml: true },
        { node: version },
        allModules,
      );
    if (command === "operation_plan_v2") {
      signed++;
      expect(args).toEqual({
        request: {
          schemaVersion: 2,
          subject: { kind: "tool", toolId: "node" },
          request: {
            snapshotRequestId: report.snapshotRequestId,
            intent: { action: "install", providerId: "mise", packageId: "node", version },
          },
        },
      });
      return {
        schemaVersion: 2,
        subject: { kind: "tool", toolId: "node" },
        plan: {
          schemaVersion: 1,
          planId: "signed-node",
          createdAt: Date.now(),
          expiresAt: Date.now() + 120_000,
          snapshotGeneration: "1",
          snapshotRequestId: report.snapshotRequestId,
          action: "install",
          target: {
            providerPackage: {
              providerId: "mise",
              packageId: "node",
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
                "core:node@" + (signed === 1 ? "22.0.0" : version),
              ],
              cwd: directory,
              environmentKeys: [],
            },
          ],
        },
        stepGraph: [{ stepId: "signed-node-step-0", stepIndex: 0, dependsOn: [] }],
      };
    }
    if (command === "operation_execute") {
      dispatched++;
      if (dispatched === 1)
        await new Promise<void>((resolve) => {
          resume = resolve;
        });
      elapsed += 120_001;
      expect(args).toEqual({ planId: "signed-node" });
      return {
        schemaVersion: 1,
        id: "signed-node",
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
  fireEvent.click(await screen.findByRole("button", { name: "核对 Node.js" }));
  await screen.findByRole("button", { name: "预览 Node 安装计划" });
  expect(screen.queryByRole("button", { name: /使用已声明的 Node.js/ })).toBeNull();
  state.snapshotObservedAt = Date.now() - 120_001;
  state.report = { ...report, observedAt: Date.now(), candidates: [] };
  view.rerender(page(true));
  expect(screen.queryByRole("button", { name: /使用已声明的 Node.js/ })).toBeNull();
  expect(screen.getByText(/核对已过期/)).toBeTruthy();
  state.snapshotObservedAt = Date.now();
  state.report = {
    ...report,
    declarations: [{ ...report.declarations[0], source: "mise tools.core:node" }],
    candidates: [],
  };
  view.rerender(page(true));
  const shortcut = await screen.findByRole("button", {
    name: "使用已声明的 Node.js 22.14.0 预览安装",
  });
  const handler = (element: HTMLElement) => {
    const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"))!;
    return (Reflect.get(element, key) as { onClick: () => void }).onClick;
  };
  const openExact = handler(shortcut);
  const openLegacy = handler(screen.getByRole("button", { name: "预览 Node 安装计划" }));
  act(() => {
    openLegacy();
    openExact();
  });
  const previous = await screen.findByRole("dialog");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  const retiredPreview = handler(within(previous).getByRole("button", { name: "生成预览" }));
  fireEvent.keyDown(previous, { key: "Escape" });
  act(() => {
    openExact();
    openLegacy();
    retiredPreview();
  });
  const dialog = within(await screen.findByRole("dialog"));
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect((dialog.getByRole("textbox", { name: "Node 精确版本" }) as HTMLInputElement).value).toBe(
    version,
  );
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
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "生成预览" }));
  fireEvent.click(
    await within(screen.getByRole("dialog")).findByRole("button", { name: "执行安装" }),
  );
  fireEvent.click(screen.getByText("关闭", { selector: "button" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByText(/Node.js 安装已在后台执行/)).toBeTruthy();
  let cancelPick!: () => void;
  vi.mocked(open).mockReturnValueOnce(
    new Promise((resolve) => {
      cancelPick = () => resolve(null);
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: /^(选择文件夹|切换项目)$/ }));
  expect(screen.getByRole("button", { name: "选择中…" })).toBeTruthy();
  await act(async () => cancelPick());
  expect(screen.getByText(/Node.js 安装已在后台执行/)).toBeTruthy();
  act(() => {
    openExact();
    openLegacy();
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => resume());
  await screen.findByText(/安装回执：已核验本机 Node.js 22.14.0/);
  expect(screen.queryByText(/完整来源范围内未发现/)).toBeNull();
  expect(screen.getAllByText("上次结果 · 待重新核对")).toHaveLength(3);
  expect(screen.queryByRole("button", { name: /使用已声明的 Node.js/ })).toBeNull();
  expect([signed, dispatched]).toEqual([3, 1]);
  expect(refresh).not.toHaveBeenCalled();
  expect(screen.queryByText(/这次读取找到/)).toBeNull();
  const candidate = {
    ...fixture.report.candidates[0],
    version,
    requirementMatch: "satisfied",
  } as ProjectCandidate;
  state.snapshotId = "unrelated";
  state.report = { ...report, snapshotRequestId: "unrelated", candidates: [candidate] };
  view.rerender(page(true));
  expect(screen.queryByText(/这次读取找到/)).toBeNull();
  const readback = screen.getByRole("button", { name: "核对安装后的项目候选" });
  const readbackKey = Object.keys(readback).find((name) => name.startsWith("__reactProps$"))!;
  const recheck = (Reflect.get(readback, readbackKey) as { onClick: () => void }).onClick;
  await act(async () => {
    recheck();
    recheck();
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.queryByText(/这次读取找到/)).toBeNull();
  state.snapshotId = "explicit-install-readback";
  state.report = { ...report, snapshotRequestId: state.snapshotId, candidates: [candidate] };
  view.rerender(page(true));
  expect(screen.getByText(/这次读取找到同版本的一个可用 mise 候选/)).toBeTruthy();
  view.rerender(page(false));
  act(() => {
    old();
    recheck();
  });
  expect(refresh).toHaveBeenCalledOnce();
  expect([signed, dispatched]).toEqual([3, 1]);

  // In a separate visit the user's own inventory read is accepted, but the
  // project report returns after wall-clock expiry while the monotonic timer hasn't run.
  state.snapshotId = report.snapshotRequestId;
  state.report = { ...report, observedAt: Date.now(), candidates: [] };
  view.rerender(page(true));
  fireEvent.click(await screen.findByRole("button", { name: "核对 Node.js" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "使用已声明的 Node.js 22.14.0 预览安装" }),
  );
  fireEvent.click(
    await within(await screen.findByRole("dialog")).findByRole("button", { name: "生成预览" }),
  );
  fireEvent.click(
    await within(screen.getByRole("dialog")).findByRole("button", { name: "执行安装" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "核对安装后的项目候选" }));
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/这次读取找到/)).toBeNull();
  const now = Date.now();
  const jumped = vi.spyOn(Date, "now").mockReturnValue(now + 120_001);
  try {
    state.snapshotId = "explicit-install-readback";
    state.report = { ...report, snapshotRequestId: state.snapshotId, candidates: [candidate] };
    view.rerender(page(true));
    expect(screen.queryByText(/这次读取找到/)).toBeNull();
  } finally {
    jumped.mockRestore();
  }
  view.rerender(page(true));
  expect(screen.queryByText(/这次读取找到/)).toBeNull();
  expect([signed, dispatched]).toEqual([4, 2]);
});
