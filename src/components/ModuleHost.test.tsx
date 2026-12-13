// @vitest-environment jsdom
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import definitions from "../data/modules.json";
import { allModules, useModules, type Selection } from "../lib/modules";
import ModuleHost from "./ModuleHost";
import ModuleCenter from "./ModuleCenter";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const ipc = vi.mocked(invoke);
beforeEach(() => ipc.mockReset());
afterEach(cleanup);

const aiOnly = { development: false, ai: true, containers: false, maintenance: false };
const catalog = (revision: number, enabled: Selection = allModules) => ({
  schemaVersion: 1,
  revision,
  enabled,
  firstRun: revision === 0,
  platform: "macos",
  modules: definitions,
});

function Active() {
  const { enabled } = useModules();
  const names = definitions.filter((m) => enabled[m.id as keyof Selection]).map((m) => m.name);
  return <p data-testid="active">{names.join("、") || "仅核心功能"}</p>;
}

const button = (name: string) => screen.getByRole("button", { name });
const toggle = (name: string) => screen.getByRole("switch", { name });

describe("ModuleHost 与内置模块设置", () => {
  it("清单无效时不挂载应用，重新读取成功后才按已保存的选择进入", async () => {
    ipc
      .mockResolvedValueOnce({ ...catalog(1), modules: [] })
      .mockResolvedValueOnce(catalog(2, aiOnly));
    render(
      <StrictMode>
        <ModuleHost preview={false}>
          <Active />
        </ModuleHost>
      </StrictMode>,
    );
    expect(screen.getByRole("status").textContent).toMatch(/正在读取/);
    expect((await screen.findByRole("alert")).textContent).toMatch(/清单无效/);
    expect(screen.queryByTestId("active")).toBeNull();
    fireEvent.click(button("重新读取"));
    expect((await screen.findByTestId("active")).textContent).toBe("AI 工作区");
    expect(ipc.mock.calls).toEqual([["module_catalog"], ["module_catalog"]]);
  });

  it("首次进入只暂存预设，保存未完成时防止重复提交和提前挂载", async () => {
    let finish!: (value: ReturnType<typeof catalog>) => void;
    const pending = new Promise<ReturnType<typeof catalog>>((resolve) => {
      finish = resolve;
    });
    ipc.mockResolvedValueOnce(catalog(0)).mockReturnValueOnce(pending);
    render(
      <ModuleHost preview={false}>
        <Active />
      </ModuleHost>,
    );
    await screen.findByRole("button", { name: "进入 Z.Env" });
    expect(button("开发与 AI").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button("仅 AI"));
    expect(toggle("容器管理").getAttribute("aria-checked")).toBe("false");
    expect(toggle("AI 工作区").getAttribute("aria-checked")).toBe("true");
    expect(ipc).toHaveBeenCalledTimes(1);
    fireEvent.click(button("进入 Z.Env"));
    const saving = button("应用中…");
    expect(saving.hasAttribute("disabled")).toBe(true);
    expect(toggle("开发环境").hasAttribute("disabled")).toBe(true);
    expect(button("全部功能").hasAttribute("disabled")).toBe(true);
    fireEvent.click(saving);
    expect(screen.queryByTestId("active")).toBeNull();
    expect(ipc.mock.calls).toEqual([
      ["module_catalog"],
      ["module_save", { revision: 0, enabled: aiOnly }],
    ]);
    finish(catalog(1, aiOnly));
    expect((await screen.findByTestId("active")).textContent).toBe("AI 工作区");
    expect(screen.queryByText("欢迎使用 Z.Env")).toBeNull();
  });

  it("已有用户撤销不写入；保存失败保留草稿和原选择，重试成功后使用新修订号", async () => {
    const minimal = { ...aiOnly, ai: false };
    ipc
      .mockResolvedValueOnce(catalog(7, aiOnly))
      .mockRejectedValueOnce("仍有任务在运行")
      .mockResolvedValueOnce(catalog(8, minimal))
      .mockResolvedValueOnce(catalog(9, allModules));
    render(
      <ModuleHost preview={true}>
        <Active />
        <ModuleCenter />
      </ModuleHost>,
    );
    const active = await screen.findByTestId("active");
    expect(button("应用更改").hasAttribute("disabled")).toBe(true);
    fireEvent.click(button("全部功能"));
    fireEvent.click(button("撤销更改"));
    expect(button("仅 AI").getAttribute("aria-pressed")).toBe("true");
    expect(ipc).toHaveBeenCalledTimes(1);
    fireEvent.click(toggle("AI 工作区"));
    fireEvent.click(button("应用更改"));
    expect((await screen.findByRole("alert")).textContent).toContain("仍有任务在运行");
    expect(active.textContent).toBe("AI 工作区");
    expect(toggle("AI 工作区").getAttribute("aria-checked")).toBe("false");
    fireEvent.click(button("应用更改"));
    await waitFor(() => expect(active.textContent).toBe("仅核心功能"));
    expect(screen.getByRole("status").textContent).toBe("已应用到当前预览");
    fireEvent.click(button("全部功能"));
    fireEvent.click(button("应用更改"));
    await waitFor(() => expect(active.textContent).toContain("容器管理"));
    expect(ipc.mock.calls.slice(1)).toEqual([
      ["module_save", { revision: 7, enabled: minimal }],
      ["module_save", { revision: 7, enabled: minimal }],
      ["module_save", { revision: 8, enabled: allModules }],
    ]);
  });
});
