// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { presetImport } from "../api";
import type { UserPresetsApi } from "../lib/useUserPresets";
import PresetLibrary, { type PresetChoice } from "./PresetLibrary";

vi.mock("../api", () => ({
  replaceTools: vi.fn(),
  presetImport: vi.fn(),
  presetParseTools: vi.fn(),
  errorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  ask: vi.fn(),
}));

function presets(overrides: Partial<UserPresetsApi> = {}): UserPresetsApi {
  return {
    userPresets: [],
    persist: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
    remember: vi.fn(() => Promise.resolve(true)),
    ...overrides,
  };
}

function renderLibrary(overrides: Partial<Parameters<typeof PresetLibrary>[0]> = {}) {
  const onUse = vi.fn();
  const onExport = vi.fn();
  const props = {
    presets: presets(),
    useHint: "点击预览并装到整机",
    onUse,
    onExport,
    onImported: vi.fn(),
    onError: vi.fn(),
    ...overrides,
  };
  const view = render(<PresetLibrary {...props} />);
  return { ...view, onUse, onExport, props };
}

afterEach(cleanup);

describe("PresetLibrary", () => {
  it("点击内置预设卡片交出可用的 toml 载荷", () => {
    const { onUse } = renderLibrary();
    const cards = document.querySelectorAll<HTMLButtonElement>(".preset-card");
    expect(cards.length).toBeGreaterThan(0);

    fireEvent.click(cards[0]);
    expect(onUse).toHaveBeenCalledTimes(1);
    const choice = onUse.mock.calls[0][0] as PresetChoice;
    expect(choice.name).toBeTruthy();
    expect(choice.toml).toContain("[tools]");
  });

  it("安装通道被占用时禁用卡片并给出原因", () => {
    renderLibrary({ useDisabled: true, useDisabledHint: "快照重建进行中" });
    const card = document.querySelector<HTMLButtonElement>(".preset-card");
    expect(card?.disabled).toBe(true);
    expect(card?.title).toBe("快照重建进行中");
  });

  it("取消同名覆盖后不会应用导入的配置", async () => {
    const remember = vi.fn().mockResolvedValue(false);
    vi.mocked(open).mockResolvedValueOnce("/work/example.toml");
    vi.mocked(presetImport).mockResolvedValueOnce({
      path: "/work/example.toml",
      name: "已存在",
      tools: [],
      description: null,
    });
    const { props } = renderLibrary({ presets: presets({ remember }) });
    fireEvent.click(screen.getByRole("button", { name: "导入预设" }));
    await waitFor(() => expect(remember).toHaveBeenCalledOnce());
    expect(props.onImported).not.toHaveBeenCalled();
  });

  it("文件选择器失败时显示错误，允许重试", async () => {
    vi.mocked(open).mockRejectedValueOnce(new Error("无法选择文件"));
    const { props } = renderLibrary();
    fireEvent.click(screen.getByRole("button", { name: "导入预设" }));
    await waitFor(() => expect(props.onError).toHaveBeenCalledWith("无法选择文件"));
    expect(screen.getByRole("button", { name: "导入预设" })).toHaveProperty("disabled", false);
  });

  it("我的预设可导出，删除需要确认", async () => {
    const remove = vi.fn();
    const { onExport } = renderLibrary({
      presets: presets({
        userPresets: [{ name: "工作环境", content: '[tools]\nnode = "22"', description: "自用" }],
        remove,
      }),
    });

    expect(screen.getByText("工作环境")).toBeTruthy();

    // 内置卡片也有导出按钮，「我的预设」渲染在其后，取最后一个。
    const exports = screen.getAllByTitle("导出为可分享的预设文件");
    fireEvent.click(exports[exports.length - 1]);
    expect(onExport).toHaveBeenCalledTimes(1);
    expect((onExport.mock.calls[0][0] as PresetChoice).toml).toContain("node");

    vi.mocked(ask).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    fireEvent.click(screen.getByTitle("删除该预设"));
    await waitFor(() => expect(ask).toHaveBeenCalledOnce());
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTitle("删除该预设"));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("工作环境"));
  });
});
