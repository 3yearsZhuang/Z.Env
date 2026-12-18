// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import fixture from "../../fixtures/project-environment/contract-v1.json";
import { allModules, Modules } from "../lib/modules";
import { demoReadiness } from "../lib/projectReadinessPreview";
import { useProjectEnvironment } from "../lib/useProjectEnvironment";
import ProjectsView from "./ProjectsView";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../lib/useProjectEnvironment", () => ({
  useProjectEnvironment: vi.fn(),
  usePythonProjectEnvironment: vi.fn(),
}));
vi.mock("./TomlEditor", () => ({ default: () => null }));
vi.mock("./PresetLibrary", () => ({ default: () => null }));
afterEach(cleanup);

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
    candidates: [{ ...fixture.report.candidates[0], requirementMatch: "unknown" }],
  };
  const state = {
    report,
    snapshotId: report.snapshotRequestId,
    loading: false,
    cancelling: false,
    error: null,
    stale: false,
    probe: vi.fn(),
    refresh: vi.fn(),
    cancel: vi.fn(),
  };
  vi.mocked(useProjectEnvironment).mockReturnValue(
    state as ReturnType<typeof useProjectEnvironment>,
  );
  let signed = 0;
  let dispatched = 0;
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
      return null;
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
  state.report = { ...report, candidates: [] };
  view.rerender(page(true));
  const shortcut = await screen.findByRole("button", {
    name: "使用已声明的 Node.js 22.14.0 预览安装",
  });
  fireEvent.click(shortcut);
  const dialog = within(await screen.findByRole("dialog"));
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
  view.rerender(page(false));
  act(() => old());
  expect([signed, dispatched]).toEqual([2, 0]);
});
