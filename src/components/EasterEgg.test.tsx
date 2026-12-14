// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listRegistry, listTools } from "../api";
import EasterEgg from "./EasterEgg";

vi.mock("../api", () => ({
  listTools: vi.fn(),
  listRegistry: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(listTools).mockResolvedValue([]);
  vi.mocked(listRegistry).mockResolvedValue([]);
});

afterEach(cleanup);

describe("EasterEgg 无障碍", () => {
  it("是模态对话框并把焦点收进面板", async () => {
    render(<EasterEgg onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog", { name: "彩蛋" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBe(
      screen.getByRole("heading", { name: "彩蛋" }).id,
    );
    expect(document.activeElement).toBe(dialog);
    expect(screen.getByRole("button", { name: "关闭彩蛋面板" })).toBeTruthy();
    expect(await screen.findByText(/暂未返回可用的运行时/)).toBeTruthy();
  });

  it("Esc 关闭并恢复触发按钮焦点", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const trigger = document.body.appendChild(document.createElement("button"));
    trigger.focus();
    const { unmount } = render(<EasterEgg onClose={onClose} />);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    trigger.remove();
  });

  it("Tab 焦点循环停留在面板内", async () => {
    const user = userEvent.setup();
    render(<EasterEgg onClose={vi.fn()} />);
    const close = screen.getByRole("button", { name: "关闭彩蛋面板" });
    await user.tab();
    expect(document.activeElement).toBe(close);
    await user.tab();
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
  });

  it("自检或打赏图片加载失败时避免展示虚假的成功状态或占位码", async () => {
    vi.mocked(listRegistry).mockRejectedValueOnce(new Error("失败"));
    render(<EasterEgg onClose={vi.fn()} />);
    expect(await screen.findByText(/自检未完成/)).toBeTruthy();
    fireEvent.error(screen.getByRole("img", { name: "微信收款码" }));
    expect(screen.getByText("微信收款码加载失败")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "微信收款码" })).toBeNull();
    expect(screen.getByRole("img", { name: "支付宝收款码" })).toBeTruthy();
  });
});
