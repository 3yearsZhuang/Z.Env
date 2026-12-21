import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import definitions from "../data/modules.json";
import { allModules, moduleCatalog, opsTitle, saveModules, visible } from "./modules";
import type { Tab } from "./nav";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const ipc = vi.mocked(invoke);
beforeEach(() => ipc.mockReset());

const catalog = {
  schemaVersion: 1,
  revision: 3,
  platform: "macos",
  firstRun: false,
  enabled: allModules,
  modules: definitions,
};

describe("内置模块 IPC", () => {
  it("接受旧用户没有模块偏好、但不需要首次引导的清单", async () => {
    const legacy = { ...catalog, revision: 0 };
    ipc.mockResolvedValueOnce(legacy);
    expect(await moduleCatalog()).toEqual(legacy);
    expect(ipc).toHaveBeenCalledWith("module_catalog");
  });

  it.each([
    ["未知协议", { schemaVersion: 2 }],
    ["负修订号", { revision: -1 }],
    ["非整数修订号", { revision: 1.5 }],
    ["缺失首次标记", { firstRun: undefined }],
    ["非布尔开关", { enabled: { ...allModules, ai: "false" } }],
    ["缺少开关", { enabled: { ai: true } }],
    ["缺少模块", { modules: definitions.slice(1) }],
    ["重复模块", { modules: [definitions[1], ...definitions.slice(1)] }],
    ["缺少权限说明", { modules: [{ ...definitions[0], access: "" }, ...definitions.slice(1)] }],
  ])("不接纳%s的清单", async (_, patch) => {
    ipc.mockResolvedValueOnce({ ...catalog, ...patch });
    await expect(moduleCatalog()).rejects.toThrow(/清单无效/);
  });

  it("用当前版本提交完整选择，并检查返回的选择和新版本", async () => {
    const enabled = { ...allModules, ai: false };
    const saved = { ...catalog, revision: 4, enabled };
    ipc.mockResolvedValueOnce(saved);
    expect(await saveModules(3, enabled)).toEqual(saved);
    expect(ipc).toHaveBeenCalledWith("module_save", { revision: 3, enabled });
    for (const invalid of [
      { ...saved, revision: 3 },
      { ...saved, revision: 2 },
      { ...saved, enabled: allModules },
      { ...saved, modules: [] },
    ]) {
      ipc.mockResolvedValueOnce(invalid);
      await expect(saveModules(3, enabled)).rejects.toThrow();
    }
  });
});

describe("模块导航", () => {
  it("四个开关的全部 16 种组合均按各自归属控制主入口和子页面", () => {
    for (let bits = 0; bits < 16; bits++) {
      const enabled = {
        development: !!(bits & 1),
        ai: !!(bits & 2),
        containers: !!(bits & 4),
        maintenance: !!(bits & 8),
      };
      const { development, ai, containers, maintenance } = enabled;
      const expected: Record<Tab, boolean> = {
        dashboard: true,
        projects: true,
        history: true,
        settings: true,
        "settings-modules": true,
        "settings-general": true,
        runtime: development,
        software: development,
        env: development,
        preset: development,
        doctor: development,
        node: development,
        python: development,
        java: development,
        managed: development,
        snapshot: development,
        ai,
        mcp: ai,
        skill: ai,
        prompt: ai,
        ops: containers || maintenance,
        docker: containers,
        containers,
        services: maintenance,
        caches: maintenance,
      };
      for (const tab of Object.keys(expected) as Tab[]) {
        expect(visible(tab, enabled), `${bits}: ${tab}`).toBe(expected[tab]);
      }
      if (expected.ops) {
        const title =
          containers && maintenance ? "服务与容器" : containers ? "容器管理" : "本地服务";
        expect(opsTitle(enabled)).toBe(title);
      }
    }
  });
});
